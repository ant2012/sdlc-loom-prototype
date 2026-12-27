# Starts a small shop on the version in /code, for the checks next to this file. They go through the API and the staff pages,
# as people and programs do, and only print what came out. Whether it is right is not for them to say.
ENV['RAILS_ENV'] = 'test'
require 'rails/all'
require 'solidus_core'
require 'solidus_api'
require 'solidus_backend'
require 'solidus_legacy_promotions' if ENV['LEGACY'] == '1'
require 'spree/testing_support/dummy_app'
# The database is made anew for each run.
DummyApp.setup(gem_root: '/tmp/shop', lib_name: 'checks', auto_migrate: false)
Rails.root.join('db').mkpath
ActiveRecord::Migration.verbose = false
ActiveRecord::Migrator.migrations_paths.each { |path| ActiveRecord::MigrationContext.new([path]).migrate }
ActiveRecord::Base.connection.schema_cache.clear!
ActiveRecord::Base.descendants.each(&:reset_column_information)
Rails.application.reload_routes!
require 'rspec/rails'
require 'spree/testing_support/factory_bot'
require 'spree/testing_support/authorization_helpers'
Spree::TestingSupport::FactoryBot.add_paths_and_load!
ActiveJob::Base.queue_adapter = :test

module Shop
  HEADERS = { 'Authorization' => 'Bearer x' }.freeze

  # Prints one line for the comparison. In a control, the doubtful part is missing, so it should never change.
  def saw(statement, name, control: false, **seen)
    puts "\nCHECK #{{ statement: statement, case: name, saw: seen, **(control ? { control: true } : {}) }.to_json}"
  end

  def fresh = Spree::Order.find(order.id)

  # The order as staff see it, and the tax lines that are kept with it.
  def totals
    o = fresh
    lines = Spree::Adjustment.where(order_id: o.id).tax.order(:id).map { |a| "#{a.adjustable_type.demodulize} #{a.amount}" }
    { total: o.total, tax: o.additional_tax_total, tax_lines: lines, payment: o.payment_state, owed_to_the_shop: o.outstanding_balance }
  end

  def call(verb, path, params = {})
    public_send(verb, path, params: params, headers: HEADERS)
    raise "#{verb} #{path}: #{response.status} #{response.body[0, 600]}" unless response.status < 400
  end

  # A staff page answers with another page when it has saved something.
  def staff(verb, path, params)
    call(verb, path, params)
    raise "#{path} was not saved" unless response.status == 302
  end

  def product(name, category) = create(:product, name: name, price: 100, tax_category: category).master.tap { |v| v.stock_items.first.set_count_on_hand(50) }

  def address(state, city = 'Town') = { name: 'A Person', address1: '1 Street', city: city, zipcode: '12345', phone: '5550100', country_id: state.country_id, state_id: state.id }

  def addresses(state, city = 'Town') = { bill_address_attributes: address(state, city), ship_address_attributes: address(state, city) }

  def staff_change_address(state, city = 'Town')
    staff(:put, "/admin/orders/#{order.number}/customer", order: { email: 'someone@example.com', use_billing: '0', **addresses(state, city) })
  end

  def to_delivery(state)
    call(:put, "/api/checkouts/#{order.number}/next")
    call(:put, "/api/checkouts/#{order.number}", order: addresses(state))
  end

  # Places the order. A check that has not arrived stays open.
  def pay_and_place(check, arrived: true)
    call(:put, "/api/checkouts/#{order.number}/next") if fresh.state == 'delivery'
    o = fresh
    o.payments.create!(payment_method: check, amount: o.total)
    o.next! until o.state == 'confirm'
    call(:put, "/api/checkouts/#{order.number}/complete")
    fresh.payments.each { |p| p.capture! if p.checkout? || p.pending? } if arrived
  end

  def email_lines
    mail = Spree::OrderMailer.confirm_email(fresh)
    (mail.text_part || mail).body.to_s.lines.map(&:strip).grep(/tax|total/i)
  end
end

RSpec.configure do |c|
  c.use_transactional_fixtures = true
  c.include FactoryBot::Syntax::Methods
  c.include Shop
end
