# frozen_string_literal: true
# Checks claims of the scenarios that a second agent drafted into Loom. See docs/ingestion.md.
require 'rails_helper'
RSpec.describe 'ingestion probes' do
  let!(:reason) { Spree::RefundReason.find_or_create_by!(name: 'Return processing', mutable: false) }
  let!(:credit_type) { create(:primary_credit_type) }
  let!(:category) { create(:store_credit_category, :reimbursement) }
  let(:staff) { create(:user, email: 'staff@example.com') }
  let(:order) { create(:shipped_order, line_items_count: 2) }
  let(:units) { order.inventory_units.to_a }
  let(:location) { order.shipments.first.stock_location }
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
  def attempt = begin; yield; rescue => e; "#{e.class}: #{e.message}"; end
  def show(k, v) = puts("PROBE #{k}: #{v}")
  def stock(variant, count) = variant.stock_items.each { |s| s.set_count_on_hand(count) }

  def exchange(unit)
    stock(unit.variant, 5)
    item = rma([unit], exchange_variant: unit.variant).return_items.first
    item.accept!
    r = Spree::Reimbursement.create!(order: order, return_items: [item])
    show 'exchange', "#{try(r)} state=#{r.reload.reimbursement_status}"
    item.reload
  end

  [false, true].each do |back|
    it "I1 the replacement is returned, original #{back ? 'came back before' : 'kept'} (RR-11, SC-67)" do
      item = exchange(units[0])
      if back
        Spree::CustomerReturn.create!(stock_location: location, return_items: [item]); item.reload.receive!
      end
      replacement = item.exchange_inventory_unit
      replacement.shipment.update_columns(state: 'shipped', shipped_at: Time.current)
      replacement.update_columns(state: 'shipped')
      second = rma([replacement.reload]).return_items.first
      before = second.amount
      record_return([second])
      show "I1 original back=#{back}", "original=#{item.reload.reception_status} replacement amount before=#{before} after=#{second.reload.amount} acceptance=#{second.acceptance_status} price=#{units[0].line_item.price}"
    end
  end

  it 'I2 one of two equal items is cancelled, the other returned (SC-59 V5)' do
    o = create(:order_ready_to_ship, line_items_attributes: [{ quantity: 2, price: 10 }])
    a, b = o.inventory_units.to_a
    Spree::OrderCancellations.new(o).short_ship([a])
    b.reload.update_columns(state: 'shipped')
    show 'I2', "units=2 at 10, one cancelled. suggested for the other=#{Spree::ReturnItem.from_inventory_unit(b.reload).amount} line total=#{o.reload.line_items.first.total}"
  end

  it 'I3 the same reimbursement is carried out twice (SC-62 V6)' do
    r = reimbursement_for(record_return(rma([units[0]]).return_items.to_a))
    one = try(r); two = try(r)
    show 'I3', "first=#{one} second=#{two} state=#{r.reload.reimbursement_status} refunds=#{r.refunds.map { |x| [x.amount.to_s, x.transaction_id] }}"
  end

  it 'I4 shipping cost of a replacement (SC-66 V7)' do
    item = exchange(units[0])
    s = item.exchange_inventory_unit.shipment
    o = Spree::Order.find(order.id)
    at = [s.reload.state, s.cost.to_s, o.shipment_total.to_s, o.total.to_s, o.outstanding_balance.to_s, o.payment_state]
    o.recalculate
    show 'I4', "after exchange=#{at} after recalculation=#{[s.reload.state, s.cost.to_s, o.shipment_total.to_s, o.total.to_s, o.outstanding_balance.to_s, o.payment_state]}"
  end

  it 'I6 the rest of an order comes back after one item was cancelled (SC-56 V5)' do
    units[1].cancel!
    record_return(rma([units[0]]).return_items.to_a)
    show 'I6', "units=#{order.reload.inventory_units.map(&:state)} order=#{order.state}"
  end

  it 'I7 an item of another order on a return request (SC-53 V5)' do
    other = create(:shipped_order)
    show 'I7', attempt { a = rma([other.inventory_units.first]); "accepted, state=#{a.state}, same order=#{a.return_items.first.inventory_unit.order_id == a.order_id}" }
  end

  it 'I8 cancelling items of a shipment (SC-70 V1, V2, V7, V9)' do
    o = create(:order_ready_to_ship, line_items_count: 1)
    u = o.inventory_units.first
    item = u.variant.stock_items.find_by(stock_location: o.shipments.first.stock_location)
    before = item.reload.count_on_hand
    Spree::OrderCancellations.new(o).short_ship([u])
    s = o.shipments.first.reload
    show 'I8 nothing sent', "order=#{o.reload.state} shipment=#{s.state} shipped_at set=#{!s.shipped_at.nil?} shipping kept=#{o.shipment_total} stock change=#{item.reload.count_on_hand - before}"
    order.shipments.update_all(shipped_at: 100.days.ago)
    Spree::OrderCancellations.new(order).short_ship([units[0].reload])
    show 'I8 sent 100 days ago', "shipped_at days ago=#{((Time.current - order.shipments.first.reload.shipped_at) / 1.day).round}"
  end

  it 'I9 deleting a request after its item was received (SC-54 V7)' do
    a = rma([units[0]])
    cr = record_return(a.return_items.to_a)
    show 'I9', "#{attempt { a.reload.destroy ? 'deleted' : 'refused' }} return items left=#{cr.reload.return_items.count}"
  end

  it 'I10 balance after paying back with new store credit (SC-73 V2)' do
    r = reimbursement_for(record_return(rma([units[0]], preferred_reimbursement_type: credit).return_items.to_a))
    result = try(r); order.reload.recalculate
    show 'I10', "#{result} state=#{r.reload.reimbursement_status} credit=#{Spree::StoreCredit.sum(:amount)} balance=#{order.outstanding_balance} payment_state=#{order.payment_state}"
  end

  it 'I11 a second reimbursement after a failed one (SC-60 V4)' do
    cr = record_return(rma([units[0]], amount: 500).return_items.to_a)
    r = reimbursement_for(cr); first = try(r)
    second = reimbursement_for(cr.reload)
    mails = 0
    allow(Spree::ReimbursementMailer).to receive(:reimbursement_email).and_wrap_original { |m, *a| mails += 1; m.call(*a) }
    show 'I11', "first=#{first} second items=#{second.return_items.count} result=#{try(second)} state=#{second.reload.reimbursement_status} total=#{second.total} email=#{mails}"
  end

  it 'I12 a returned item fills a waiting order (SC-56 V3)' do
    v = units[0].variant
    stock_item = v.stock_items.find_by(stock_location: location)
    stock_item.update_columns(backorderable: true, count_on_hand: 0)
    waiting = create(:order_ready_to_ship, line_items_attributes: [{ variant: v, quantity: 1 }], stock_location: location)
    waiting.inventory_units.update_all(state: 'backordered', pending: false)
    stock_item.reload.update_columns(count_on_hand: -1)
    record_return(rma([units[0]]).return_items.to_a)
    show 'I12', "waiting unit=#{waiting.inventory_units.first.reload.state} stock=#{stock_item.reload.count_on_hand}"
  end

  it 'I13 switch to store credit after part was paid (SC-65 V4)' do
    Spree::Refund.new(payment: order.payments.first, amount: order.payments.first.amount - 4, reason: reason).perform!
    items = rma([units[0]]).return_items.to_a
    r = reimbursement_for(record_return(items)); first = try(r)
    items[0].reload.update!(override_reimbursement_type: credit)
    second = try(r)
    show 'I13', "first=#{first} second=#{second} refunded=#{r.reload.refunds.sum(:amount)} credit=#{Spree::StoreCredit.sum(:amount)} state=#{r.reimbursement_status}"
  end

  it 'I14 every item rejected (SC-58 V5)' do
    items = rma([units[0]]).return_items.to_a
    order.update_columns(completed_at: 400.days.ago)
    cr = record_return(items)
    show 'I14', "acceptance=#{items[0].reload.acceptance_status} shown as reimbursed=#{cr.fully_reimbursed?} reimbursements=#{cr.reimbursements.count}"
  end
end

RSpec.describe 'ingestion probe without a surrounding transaction' do
  self.use_transactional_tests = false
  after { DatabaseCleaner.clean_with(:truncation) }

  it 'I5 one shipment sent, another on backorder: cancel (SC-68 V7)' do
    o = create(:order_ready_to_ship, line_items_count: 2)
    unit = o.inventory_units.last
    other = o.shipments.create!(stock_location: o.shipments.first.stock_location, cost: 0)
    unit.update_columns(shipment_id: other.id, state: 'backordered')
    first = o.shipments.first
    first.reload.inventory_units.each { |u| u.update_columns(state: 'shipped') }
    first.update_columns(state: 'shipped', shipped_at: Time.current)
    o = Spree::Order.find(o.id); o.recalculate
    # The back office uses canceled_by, which undoes everything. A transaction around the test would hide that.
    puts 'PROBE I5: ' + "shipment_state=#{o.shipment_state} offered=#{o.can_cancel?} result=#{begin; o.canceled_by(create(:user)); rescue => e; e.message; end} state=#{o.reload.state}"
  end
end
