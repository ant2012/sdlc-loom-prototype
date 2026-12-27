# A small shop with invented products. The database is made on the first start.
ENV['RAILS_ENV'] ||= 'test'
require 'rails/all'
require 'solidus_core'
require 'solidus_api'
require 'solidus_backend'
require 'spree/testing_support/dummy_app'
ENV['DATABASE_URL'] = 'sqlite3:/shop/data/shop.sqlite3'
DummyApp.setup(gem_root: '/shop/data', lib_name: 'shop', auto_migrate: false)
Rails.application.config.hosts.clear
ActiveRecord::Migration.verbose = false
if ActiveRecord::Base.connection.tables.exclude?('spree_orders')
  ActiveRecord::Migrator.migrations_paths.each { |path| ActiveRecord::MigrationContext.new([path]).migrate }
  ActiveRecord::Base.connection.schema_cache.clear!
  ActiveRecord::Base.descendants.each(&:reset_column_information)
  require 'spree/testing_support/factory_bot'
  Spree::TestingSupport::FactoryBot.add_paths_and_load!
  include FactoryBot::Syntax::Methods
  store = create(:store, default: true)
  create(:stock_location, name: 'Shop warehouse', backorderable_default: false, propagate_all_variants: true)
  create(:shipping_method, name: 'Parcel')
  create(:check_payment_method, name: 'Invoice')
  staff = create(:admin_user, email: 'connector@example.com')
  staff.update_columns(spree_api_key: 'connector')
  # The first two are made by the company. The third is bought.
  { 'KIT-1' => 'First aid kit', 'KIT-2' => 'Large first aid kit', 'BAG-1' => 'Bag' }.each do |sku, name|
    create(:product, name: name, price: 20, sku: sku).master.stock_items.first.update_columns(count_on_hand: 50)
  end
end
