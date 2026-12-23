# frozen_string_literal: true
# Checks claims of the second ingestion run.
require 'rails_helper'
RSpec.describe 'second run probes' do
  let!(:reason) { Spree::RefundReason.find_or_create_by!(name: 'Return processing', mutable: false) }
  let(:staff) { create(:user) }
  def attempt = begin; yield; rescue => e; "#{e.class}: #{e.message[0, 140]}"; end
  def show(k, v) = puts("PROBE #{k}: #{v}")
  def on_hand(v) = Spree::StockItem.where(variant_id: v.id).sum(:count_on_hand)
  def ready(n = 1, qty = 1) = create(:order_ready_to_ship, line_items_attributes: Array.new(n) { { quantity: qty, price: 10 } })

  it 'J1 confirm again after a connection error (SC-94 V2)' do
    o = create(:order_ready_to_complete)
    calls = 0
    allow_any_instance_of(Spree::PaymentMethod::BogusCreditCard).to receive(:authorize) { calls += 1; raise ActiveMerchant::ConnectionError.new('down', nil) }
    one = attempt { o.complete! }
    o = Spree::Order.find(o.id)
    p1 = o.payments.map(&:state)
    steps = []
    two = attempt { 3.times { break if o.completed?; o.state == 'confirm' ? o.complete! : o.next!; steps << o.state }; steps }
    show 'J1', "first=#{one} payments=#{p1} second=#{two} order=#{o.reload.state} completed=#{!o.completed_at.nil?} payments=#{o.payments.map(&:state)} provider calls=#{calls}"
  end

  it 'J2 payments below the total (SC-93 V4)' do
    o = create(:order_ready_to_complete)
    o.payments.first.update_columns(amount: 1)
    r = attempt { Spree::Order.find(o.id).complete! }
    o.reload
    show 'J2', "#{r} state=#{o.state} total=#{o.total} payments=#{o.payments.map { |p| [p.state, p.amount.to_s] }} payment_state=#{o.payment_state}"
  end

  it 'J3 the only product of a condition is deleted (SC-170 V2)' do
    product = create(:product)
    promo = create(:promotion, :with_order_adjustment, weighted_order_adjustment_amount: 5, apply_automatically: true)
    rule = Spree::Promotion::Rules::Product.create!(promotion: promo, products: [product])
    o = create(:order_with_line_items)
    before = rule.reload.eligible?(o)
    product.discard
    promo = Spree::Promotion.find(promo.id)
    Spree::PromotionHandler::Cart.new(o).activate; o.recalculate
    show 'J3', "applies before=#{before} after=#{promo.rules.first.eligible?(o)} discount on an unrelated order=#{o.reload.promo_total}"
  end

  it 'J4 a per-piece discount in another currency (SC-121 V8)' do
    promo = create(:promotion, apply_automatically: true)
    calc = Spree::Calculator::FlexiRate.new(preferred_first_item: 1000, preferred_additional_item: 0, preferred_currency: 'JPY')
    Spree::Promotion::Actions::CreateItemAdjustments.create!(promotion: promo, calculator: calc)
    o = create(:order_with_line_items, line_items_price: 50)
    Spree::PromotionHandler::Cart.new(o).activate; o.recalculate
    show 'J4', "order currency=#{o.currency} goods=#{o.item_total} discount=#{o.promo_total}"
  end

  it 'J5 the provider refuses the collection (SC-102 V4, V5)' do
    [:refuse, :down].each do |how|
      o = create(:order_ready_to_complete); o.complete!
      p = o.payments.first
      allow_any_instance_of(Spree::PaymentMethod::BogusCreditCard).to receive(:capture) { how == :down ? raise(ActiveMerchant::ConnectionError.new('down', nil)) : ActiveMerchant::Billing::Response.new(false, 'no', {}, test: true) }
      r = attempt { p.capture! }
      again = attempt { Spree::Payment.find(p.id).capture! }
      p.reload
      show "J5 #{how}", "#{r} state=#{p.state} recorded as collected=#{p.capture_events.sum(:amount)} actions=#{p.actions} again=#{again}"
    end
  end

  def taxed_order(rate = 0.1)
    base = create(:order_ready_to_ship)
    zone = create(:zone, countries: [base.ship_address.country])
    cat = create(:tax_category)
    tr = create(:tax_rate, amount: rate, zone: zone, tax_categories: [cat], included_in_price: false)
    o = create(:order_ready_to_ship, line_items_attributes: [{ price: 100, quantity: 1 }], shipment_cost: 0, ship_address: base.ship_address, bill_address: base.ship_address)
    o.line_items.each { |l| l.update_columns(tax_category_id: cat.id); l.variant.update_columns(tax_category_id: cat.id); l.variant.product.update_columns(tax_category_id: cat.id) }
    o = Spree::Order.find(o.id); o.recalculate
    [o, tr, zone, cat]
  end
  it 'J6 the tax of a placed order follows later changes (SC-111 V7, SC-114 V3, SC-113 V3)' do
    o, tr, zone, = taxed_order
    a = o.additional_tax_total
    tr.update!(amount: 0.2); o = Spree::Order.find(o.id); o.recalculate; b = o.additional_tax_total
    zone.reload.destroy; o = Spree::Order.find(o.id); o.recalculate
    show 'J6 rate, zone', "placed=#{o.completed?} tax before=#{a} after rate change=#{b} after zone deleted=#{o.additional_tax_total} rates left=#{Spree::TaxRate.count}"
  end
  it 'J6b category deleted (SC-113 V3)' do
    o, _, _, cat = taxed_order
    a = o.additional_tax_total
    Spree::TaxCategory.find(cat.id).discard; o = Spree::Order.find(o.id); o.recalculate
    show 'J6b category', "tax before=#{a} after=#{o.additional_tax_total}"
  end

  it 'J7 cancel, resume, cancel again; stock taken twice (SC-136 V2, SC-137 V1, V3)' do
    o = ready(1, 2); v = o.line_items.first.variant
    v.stock_items.each { |s| s.update!(backorderable: true); s.set_count_on_hand(5) }
    Spree::OrderCancellations.new(o).short_ship([o.inventory_units.first])
    start = on_hand(v)
    o = Spree::Order.find(o.id); c = attempt { o.canceled_by(staff); o.state }
    cancelled = on_hand(v)
    o = Spree::Order.find(o.id); r = attempt { o.resume!; o.state }
    show 'J7', "start=#{start} #{c} stock=#{cancelled} #{r} stock=#{on_hand(v)} can cancel again=#{Spree::Order.find(o.id).can_cancel?} completed=#{o.completed?} units=#{o.inventory_units.reload.map(&:state)}"
  end

  it 'J8 item and order discounts together (SC-119 V3)' do
    a = create(:promotion, apply_automatically: true)
    Spree::Promotion::Actions::CreateItemAdjustments.create!(promotion: a, calculator: Spree::Calculator::FlatRate.new(preferred_amount: 8, preferred_currency: 'USD'))
    b = create(:promotion, apply_automatically: true)
    Spree::Promotion::Actions::CreateAdjustment.create!(promotion: b, calculator: Spree::Calculator::FlatRate.new(preferred_amount: 9, preferred_currency: 'USD'))
    o = create(:order_with_line_items, line_items_price: 10, shipment_cost: 0)
    Spree::PromotionHandler::Cart.new(o).activate; o.recalculate
    show 'J8', "goods=#{o.item_total} discounts=#{o.adjustment_total} total=#{o.total}"
  end

  it 'J9 deleting an item of a placed order, and emptying it (SC-133 V1, SC-82 V1)' do
    o = ready(1, 2); v = o.line_items.first.variant
    v.stock_items.each { |s| s.set_count_on_hand(5) }
    o = Spree::Order.find(o.id); o.contents.remove(v, 1); lower = on_hand(v)
    o = Spree::Order.find(o.id); o.contents.remove_line_item(o.line_items.first)
    p2 = ready(1, 2); w = p2.line_items.first.variant; w.stock_items.each { |s| s.set_count_on_hand(5) }; full = on_hand(w)
    r = attempt { Spree::Order.find(p2.id).empty! ; 'emptied' }
    show 'J9', "start=5 one piece less=#{lower} item deleted=#{on_hand(v)} | #{r}: items=#{p2.reload.line_items.count} stock before=#{full} after=#{on_hand(w)}"
  end

  it 'J10 goodwill refund on a paid order (SC-107 V5)' do
    o = ready; Spree::Refund.new(payment: o.payments.first, amount: 3, reason: reason).perform!
    o = Spree::Order.find(o.id); o.recalculate
    show 'J10', "payment_state=#{o.payment_state} balance=#{o.outstanding_balance} shipments=#{o.shipments.map(&:state)}"
  end

  it 'J11 one excluded product (SC-120 V10)' do
    promo = create(:promotion, :with_line_item_adjustment, adjustment_rate: 2, apply_automatically: true)
    o = create(:order_with_line_items, line_items_count: 2, line_items_price: 10)
    o.line_items.last.variant.product.update_columns(promotionable: false)
    o = Spree::Order.find(o.id); Spree::PromotionHandler::Cart.new(o).activate; o.recalculate
    show 'J11', "discount=#{o.promo_total}"
  end

  it 'J12 a location with shipments is deleted (SC-178 V4)' do
    o = ready; l = o.shipments.first.stock_location
    r = attempt { l.destroy ? 'deleted' : 'refused' }
    show 'J12', "#{r} shipment location=#{Spree::Order.find(o.id).shipments.first.stock_location.inspect}"
  end

  it 'J13 a resumed order returned in full, and new promotions on it (SC-147 V2, SC-118 V4)' do
    o = ready; o.canceled_by(staff); o = Spree::Order.find(o.id); o.resume!
    create(:promotion, :with_order_adjustment, weighted_order_adjustment_amount: 4, apply_automatically: true)
    o = Spree::Order.find(o.id); Spree::PromotionHandler::Cart.new(o).activate; o.recalculate
    show 'J13', "state=#{o.state} new promotion=#{o.promo_total} can be returned=#{o.can_return?}"
  end

  it 'J14 second copy of a product (SC-169 V1, V2)' do
    pr = create(:product, price: 10); v = create(:variant, product: pr, price: 99)
    c = attempt { Spree::ProductDuplicator.new(pr.reload).duplicate }
    d = attempt { Spree::ProductDuplicator.new(pr.reload).duplicate; 'copied' }
    show 'J14', "copied variant price=#{c.respond_to?(:variants) ? c.reload.variants.map { |x| x.price.to_s } : c} second=#{d}"
  end

  it 'J15 resume after the goods were sold to others (SC-137 V1, V2)' do
    [true, false].each do |back|
      o = ready(1, 2); v = o.line_items.first.variant
      v.stock_items.each { |s| s.update!(backorderable: back); s.set_count_on_hand(0) }
      o = Spree::Order.find(o.id); o.canceled_by(staff)
      v.stock_items.each { |s| s.reload.set_count_on_hand(0) }
      o = Spree::Order.find(o.id); r = attempt { o.resume!; 'resumed' }
      o = Spree::Order.find(o.id)
      show "J15 backorder=#{back}", "#{r} order=#{o.state} stock=#{on_hand(v)} shipments=#{o.shipments.map(&:state)} units=#{o.inventory_units.map(&:state)}"
    end
  end

  it 'J16 one of three pieces is cancelled, then staff remove some or all (SC-143 V4)' do
    [1, 2, 3].each do |n|
      o = ready(1, 3); v = o.line_items.first.variant
      v.stock_items.each { |s| s.set_count_on_hand(5) }; full = on_hand(v)
      Spree::OrderCancellations.new(o).short_ship([o.inventory_units.first]); o = Spree::Order.find(o.id)
      r = attempt { o.contents.remove(v, n, shipment: o.shipments.first); 'removed' }
      show "J16 remove #{n}", "#{r} stock before=#{full} after=#{on_hand(v)} units=#{Spree::Order.find(o.id).inventory_units.map(&:state)}"
    end
  end
end
