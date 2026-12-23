# frozen_string_literal: true
require 'rails_helper'
RSpec.describe 'loom probes' do
  let!(:reason) { Spree::RefundReason.find_or_create_by!(name: 'Return processing', mutable: false) }
  let!(:credit_type) { create(:primary_credit_type) }
  let!(:category) { create(:store_credit_category, :reimbursement) }
  let(:staff) { create(:user, email: 'staff@example.com') }
  let(:order) { create(:shipped_order, line_items_count: 2) }
  let(:units) { order.inventory_units.to_a }
  let(:location) { create(:stock_location) }
  let(:original) { Spree::ReimbursementType::OriginalPayment.create!(name: 'Original') }
  let(:credit) { Spree::ReimbursementType::StoreCredit.create!(name: 'Store credit') }
  def rma(units, attrs = {})
    Spree::ReturnAuthorization.create!(order: order, stock_location: location, return_items: units.map { |u| Spree::ReturnItem.new({ inventory_unit: u }.merge(attrs)) })
  end
  def record_return(items, how = :receive!)
    cr = Spree::CustomerReturn.create!(stock_location: location, return_items: items)
    items.each { |i| i.reload.public_send(how) }
    cr.reload
  end
  def reimbursement_for(cr) = Spree::Reimbursement.build_from_customer_return(cr).tap(&:save!)
  def try(r) = begin; Spree::Reimbursement.find(r.id).perform!(created_by: staff); 'no error'; rescue => e; "#{e.class}: #{e.message}"; end
  def show(k, v) = puts("PROBE #{k}: #{v}")

  it 'P1 refused refund, then retry' do
    r = reimbursement_for(record_return(rma([units[0]]).return_items.to_a))
    calls = 0
    allow_any_instance_of(Spree::PaymentMethod::BogusCreditCard).to receive(:credit) { calls += 1; ActiveMerchant::Billing::Response.new(false, 'refused', {}, {}) }
    show 'P1 first', "#{try(r)} | state=#{r.reload.reimbursement_status}"
    show 'P1 second', "#{try(r)} | state=#{r.reload.reimbursement_status} provider_calls=#{calls} refunds=#{r.refunds.reload.map { |x| [x.amount.to_s, x.transaction_id] }}"
  end
  [['P1b provider recovers, money left on payment', nil], ['P1c provider recovers, refund equals payment', 120]].each do |name, amt|
    it name do
      ActionMailer::Base.deliveries.clear
      items = record_return(rma([units[0]], amt ? { amount: amt } : {}).return_items.to_a)
      r = reimbursement_for(items)
      calls = []
      allow_any_instance_of(Spree::PaymentMethod::BogusCreditCard).to receive(:credit) { |*a| ok = !calls.empty?; calls << ok; ActiveMerchant::Billing::Response.new(ok, ok ? 'ok' : 'refused', {}, authorization: ok ? 'TX' : nil) }
      show "#{name} first", "#{try(r)} | state=#{r.reload.reimbursement_status}"
      mails = 0
      allow(Spree::ReimbursementMailer).to receive(:reimbursement_email).and_wrap_original { |m, *a| mails += 1; m.call(*a) }
      show "#{name} second", "#{try(r)} | state=#{r.reload.reimbursement_status} provider_results=#{calls} refunds=#{r.refunds.reload.map { |x| [x.amount.to_s, x.transaction_id] }} payment_state=#{order.reload.payment_state} email=#{mails}"
    end
  end
  it 'P2+P3 old item preferring original, retry doubles credit' do
    items = rma(units).return_items.to_a
    items[0].update!(preferred_reimbursement_type: credit); items[1].update!(preferred_reimbursement_type: original)
    order.shipments.update_all(shipped_at: 100.days.ago)
    r = reimbursement_for(record_return(items))
    show 'P3 first', "#{try(r)} | state=#{r.reload.reimbursement_status} credits=#{Spree::StoreCredit.pluck(:amount).map(&:to_s)}"
    items[1].reload.update!(override_reimbursement_type: credit)
    show 'P2 retry', "#{try(r)} | state=#{r.reload.reimbursement_status} total=#{r.total} credits=#{Spree::StoreCredit.pluck(:amount).map(&:to_s)}"
  end
  it 'P4 guest gets store credit' do
    order.update_columns(user_id: nil)
    r = reimbursement_for(record_return(rma([units[0]], preferred_reimbursement_type: credit).return_items.to_a))
    show 'P4', "#{try(r)} | state=#{r.reload.reimbursement_status} store_credits=#{Spree::StoreCredit.count} credit_rows=#{Spree::Reimbursement::Credit.pluck(:amount, :creditable_id).inspect}"
  end
  it 'P5 cancelled exchange request blocks' do
    v = create(:variant, product: units[0].variant.product, is_master: units[0].variant.is_master) rescue nil
    v ||= units[0].variant
    v.stock_items.each { |s| s.set_count_on_hand(5) }
    a = rma([units[0]], exchange_variant: units[0].variant.tap { |x| x.stock_items.each { |s| s.set_count_on_hand(5) } })
    a.cancel!
    res = begin; rma([units[0].reload]); 'allowed'; rescue => e; e.message; end
    show 'P5', "first=#{a.reload.state} second=#{res}"
  end
  it 'P6 direct refund balance' do
    before = [order.reload.payment_state, order.outstanding_balance.to_s]
    Spree::Refund.new(payment: order.payments.first, amount: 5, reason: reason).perform!
    order.reload
    show 'P6', "before=#{before} after=#{[order.payment_state, order.outstanding_balance.to_s]}"
  end
  it 'P7 in transit is accepted and paid' do
    i = rma([units[0]]).return_items.to_a
    cr = record_return(i, :in_transit!)
    r = reimbursement_for(cr)
    show 'P7', "acceptance=#{i[0].reload.acceptance_status} unit=#{units[0].reload.state} pay=#{try(r)} state=#{r.reload.reimbursement_status} refunded=#{r.refunds.sum(:amount)}"
  end
  it 'P8 two failing checks' do
    units[0].update_columns(state: 'on_hand')
    i = Spree::ReturnItem.new(inventory_unit: units[0]); i.save!
    i.attempt_accept!
    show 'P8', "no request + not shipped => #{i.reload.acceptance_status} #{i.acceptance_status_errors.keys}"
    j = rma_item = Spree::ReturnItem.new(inventory_unit: units[0], return_authorization: create(:return_authorization, order: order)); j.save!; j.attempt_accept!
    show 'P8b', "with request + not shipped => #{j.reload.acceptance_status} #{j.acceptance_status_errors.keys}"
  end
  it 'P9 amount on a free item' do
    li = units[0].line_item; li.update_columns(price: 0); order.reload.recalculate
    i = rma([units[0].reload], amount: 3).return_items.to_a
    r = reimbursement_for(record_return(i))
    show 'P9', "#{try(r)} | state=#{r.reload.reimbursement_status}"
  end
end
