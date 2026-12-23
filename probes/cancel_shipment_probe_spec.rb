require "rails_helper"
RSpec.describe "RR-14 probe" do
  let(:order) { create(:order_ready_to_ship, line_items_count: 2) }
  let(:shipment) { order.shipments.first }
  def cancel(units) = Spree::OrderCancellations.new(order).short_ship(units)
  it "one shipped, the other cancelled" do
    a, b = shipment.inventory_units.to_a
    a.update_columns(state: "shipped"); order.reload
    cancel([Spree::InventoryUnit.find(b.id)]) 
    puts "PROBE rest shipped: shipment=#{Spree::Shipment.find(shipment.id).state}"
  end
  it "all cancelled" do
    cancel(order.inventory_units.to_a)
    puts "PROBE all cancelled: shipment=#{Spree::Shipment.find(shipment.id).state}"
  end
  it "shipped shipment, all cancelled" do
    o = create(:shipped_order, line_items_count: 2)
    Spree::OrderCancellations.new(o).short_ship(o.inventory_units.to_a)
    puts "PROBE shipped then all cancelled: shipment=#{Spree::Shipment.find(o.shipments.first.id).state}"
  end
end
