# Staff refund a payment without a return.
require_relative 'setup'

RSpec.describe 'A refund by staff', type: :request do
  stub_authorization!
  let!(:store) { create(:store) }
  let(:state) { create(:state, country: create(:country, iso: 'US')) }
  let!(:method) { create(:shipping_method, name: 'Courier', cost: 10, zones: [create(:zone, countries: [state.country])]) }
  let!(:check) { create(:check_payment_method) }
  let!(:reason) { create(:refund_reason) }
  let(:order) { create(:order, store: store, email: 'someone@example.com', bill_address: nil, ship_address: nil).tap { |o| o.contents.add(product('Lamp', create(:tax_category)), 1) } }

  [[true, 'has arrived', 'SC-107 V12'], [false, 'has not arrived yet', 'SC-107 V6']].each do |arrived, words, statement|
    it "the check #{words}" do
      to_delivery(state)
      pay_and_place(check, arrived: arrived)
      payment = fresh.payments.last
      call(:post, "/admin/orders/#{order.number}/payments/#{payment.id}/refunds", refund: { amount: '5', refund_reason_id: reason.id })
      saw statement, "Staff refund 5 of a check that #{words}", control: arrived, refunds: Spree::Refund.where(payment_id: payment.id).map { |r| r.amount.to_s }, message: flash[:error], owed_to_the_shop: fresh.outstanding_balance
    end
  end
end
