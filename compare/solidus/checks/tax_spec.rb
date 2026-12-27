# A tax on goods or delivery stops applying, because the address or the delivery method changes.
require_relative 'setup'

RSpec.describe 'A tax that no longer applies', type: :request do
  stub_authorization!
  let!(:store) { create(:store) }
  let(:taxed) { create(:country, iso: 'US') }
  let(:other) { create(:country, iso: 'CA') }
  let(:taxed_state) { create(:state, country: taxed) }
  let(:other_state) { create(:state, country: other, state_code: 'ON') }
  let(:goods) { create(:tax_category, name: 'Goods') }
  let(:delivery) { create(:tax_category, name: 'Delivery') }
  let(:zone) { create(:zone, countries: [taxed]) }
  let(:everywhere) { create(:zone, countries: [taxed, other]) }
  let!(:goods_rate) { create(:tax_rate, name: 'Goods tax', zone: zone, amount: 0.1, tax_categories: [goods], show_rate_in_label: false) if goods_taxed }
  let!(:delivery_rate) { create(:tax_rate, name: 'Delivery tax', zone: zone, amount: 0.2, tax_categories: [delivery], show_rate_in_label: false) if delivery_taxed }
  let!(:courier) { create(:shipping_method, name: 'Courier', cost: 10, zones: [everywhere], tax_category: (delivery if delivery_taxed)) }
  let!(:pickup) { create(:shipping_method, name: 'Pickup', cost: 20, zones: [everywhere], tax_category: (delivery if both_taxed)) }
  let(:goods_taxed) { false }
  let(:delivery_taxed) { false }
  let(:both_taxed) { false }
  let!(:check) { create(:check_payment_method) }
  let(:order) { create(:order, store: store, email: 'someone@example.com', bill_address: nil, ship_address: nil).tap { |o| o.contents.add(product('Lamp', goods), 1) } }

  def option(method) = fresh.shipments.first.shipping_rates.find_by!(shipping_method: method).id

  def shopper_takes(method, params = {})
    call(:put, "/api/checkouts/#{order.number}", order: { shipments_attributes: [{ id: fresh.shipments.first.id, selected_shipping_rate_id: option(method) }] }, **params)
  end

  context 'the address changes' do
    let(:goods_taxed) { true }

    it 'on a placed order' do
      to_delivery(taxed_state)
      pay_and_place(check)
      staff_change_address(taxed_state, 'Other town')
      saw 'SC-133 outcome', 'Staff change the address of a paid order to another town, with the same tax', control: true, **totals
      staff_change_address(other_state)
      saw 'SC-133 outcome', 'Staff change the address of a paid order to a country without tax', **totals
      saw 'SC-138 outcome', 'The address was changed to a country without tax', email: email_lines
    end

    it 'during checkout' do
      to_delivery(taxed_state)
      call(:put, "/api/checkouts/#{order.number}", state: 'address', order: addresses(other_state))
      saw 'SC-90 V8', 'The shopper goes back and gives an address in a country without tax', **totals
      call(:put, "/api/checkouts/#{order.number}/next")
      saw 'SC-90 V8', 'The same, one step later', **totals
    end
  end

  [false, true].each do |control|
    context "the delivery method changes#{', control' if control}" do
      let(:delivery_taxed) { true }
      let(:both_taxed) { control }
      kind = control ? 'one with the same tax' : 'one without tax'

      it 'by staff' do
        staff_change_address(taxed_state)
        shipment = fresh.shipments.first
        call(:put, "/api/shipments/#{shipment.number}", shipment: { selected_shipping_rate_id: option(pickup) })
        saw 'SC-141 outcome', "Staff save the customer details, then change the delivery method to #{kind}", control: control, **totals
        pay_and_place(check)
        saw 'SC-97 outcome', "Staff had changed the delivery method to #{kind}", control: control, email: email_lines
      end

      it 'by the shopper' do
        to_delivery(taxed_state)
        shopper_takes(courier)
        shopper_takes(pickup, state: 'delivery')
        saw 'SC-99 V5', "The shopper changes the delivery method to #{kind}", control: control, **totals
      end
    end
  end
end
