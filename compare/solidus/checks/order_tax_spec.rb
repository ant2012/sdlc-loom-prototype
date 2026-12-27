# A tax on the whole order stops applying: a fixed fee for each order with bulky goods.
require_relative 'setup'

RSpec.describe 'A tax on the whole order that no longer applies', type: :request do
  stub_authorization!
  let(:taxed) { create(:country, iso: 'US') }
  let(:other) { create(:country, iso: 'CA') }
  let(:state) { create(:state, country: taxed) }
  let(:other_state) { create(:state, country: other, state_code: 'ON') }
  let!(:store) { taxed && create(:store, cart_tax_country_iso: 'US') }
  let(:bulky) { create(:tax_category, name: 'Bulky') }
  let(:plain) { create(:tax_category, name: 'Plain') }
  let!(:fee) { create(:tax_rate, name: 'Bulky goods fee', level: 'order', calculator: Spree::Calculator::FlatFee.new, amount: 5, zone: create(:zone, countries: [taxed]), tax_categories: [bulky], show_rate_in_label: false) }
  let!(:method) { create(:shipping_method, name: 'Courier', cost: 10, zones: [create(:zone, countries: [taxed, other])]) }
  let!(:check) { create(:check_payment_method) }
  let(:sofa) { product('Sofa', bulky) }
  let(:book) { product('Book', plain) }
  let(:order) { create(:order, store: store, email: 'someone@example.com', bill_address: nil, ship_address: nil) }

  def add(variant) = call(:post, "/api/orders/#{order.number}/line_items", line_item: { variant_id: variant.id, quantity: 1 })
  def item(variant) = fresh.line_items.find_by!(variant: variant)

  [[:sofa, 'the only item with the fee', false], [:book, 'an item without the fee', true]].each do |gone, words, control|
    context "without #{words}" do
      before { add(sofa); add(book) }

      it 'removed from the cart' do
        call(:delete, "/api/orders/#{order.number}/line_items/#{item(send(gone)).id}")
        saw 'SC-81 outcome', "The shopper removes #{words}", control: control, **totals
      end

      it 'set to zero in the cart' do
        call(:put, "/api/orders/#{order.number}", order: { line_items_attributes: { '0' => { id: item(send(gone)).id, quantity: 0 } } })
        saw 'SC-81 V1', "The shopper sets the quantity to zero for #{words}", control: control, **totals
      end

      it 'taken out of a placed order' do
        to_delivery(state)
        pay_and_place(check)
        call(:put, "/api/shipments/#{fresh.shipments.first.number}/remove", variant_id: send(gone).id, quantity: 1)
        saw 'SC-201 outcome', "Staff take out #{words}", control: control, **totals
      end
    end
  end

  it 'the address of a placed order changes' do
    add(sofa)
    to_delivery(state)
    pay_and_place(check)
    staff_change_address(other_state)
    saw 'SC-133 outcome', 'Staff change the address of a paid order to a country without the fee', **totals
  end
end
