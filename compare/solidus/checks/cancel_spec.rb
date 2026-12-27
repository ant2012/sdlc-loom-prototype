# Staff cancel single pieces that cannot be delivered.
require_relative 'setup'

RSpec.describe 'Pieces that cannot be delivered', type: :request do
  stub_authorization!
  let!(:store) { create(:store) }
  let(:state) { create(:state, country: create(:country, iso: 'US')) }
  # Each piece costs 10 to deliver, so the cost shows which pieces count.
  let!(:method) { create(:shipping_method, name: 'Courier', zones: [create(:zone, countries: [state.country])], calculator: Spree::Calculator::Shipping::PerItem.new(preferred_amount: 10)) }
  let!(:check) { create(:check_payment_method) }
  let(:order) { create(:order, store: store, email: 'someone@example.com', bill_address: nil, ship_address: nil).tap { |o| o.contents.add(product('Lamp', create(:tax_category)), 3) } }

  before { to_delivery(state); pay_and_place(check) }

  def shipment = fresh.shipments.first
  def cancel(count) = staff(:post, "/admin/orders/#{order.number}/cancellations/short_ship", inventory_unit_ids: shipment.inventory_units.reject(&:canceled?).first(count).map(&:id))
  def ship = call(:put, "/api/shipments/#{shipment.number}/ship")
  def money = { total: fresh.total, payment: fresh.payment_state, owed_to_the_shop: fresh.outstanding_balance }
  def deducted = Spree::Adjustment.where(order_id: order.id).cancellation.sum(:amount)

  it 'nothing is cancelled' do
    saw 'SC-143 outcome', 'No piece is cancelled', control: true, shipment: shipment.state, delivery_cost: shipment.cost, **money
  end

  it 'one of three' do
    cancel(1)
    saw 'SC-143 outcome', 'One of three pieces is cancelled', shipment: shipment.state, goods_deducted: deducted
    saw 'SC-143 V6', 'One of three pieces is cancelled, and delivery is paid for each piece', delivery_cost: shipment.cost, **money
    ship
    saw 'SC-143 outcome', 'The other two are then shipped', shipment: shipment.state, order: fresh.shipment_state
  end

  it 'all, before shipping' do
    cancel(3)
    saw 'SC-143 outcome', 'All three pieces are cancelled at once', goods_deducted: deducted
    saw 'SC-143 V6', 'All three pieces are cancelled at once', delivery_cost: shipment.cost, **money
    saw 'SC-143 V3', 'All pieces are cancelled before the shipment leaves', shipment: shipment.state, has_a_shipping_time: !shipment.shipped_at.nil?, order: fresh.shipment_state
  end

  it 'after shipping' do
    ship
    cancel(1)
    saw 'SC-143 V1', 'One piece is cancelled after the shipment has left', shipment: shipment.state, order: fresh.shipment_state
    cancel(2)
    saw 'SC-143 V1', 'The other pieces are cancelled as well', shipment: shipment.state, order: fresh.shipment_state
  end
end
