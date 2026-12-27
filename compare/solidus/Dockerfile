FROM ruby:3.3
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends libsqlite3-dev imagemagick nodejs && rm -rf /var/lib/apt/lists/*
ENV RAILS_ENV=test RAILS_VERSION="~> 7.2.0" DB=sqlite RAILS_DEPRECATIONS_BEHAVIOR=silence ACTIVE_STORAGE_VARIANT_PROCESSOR=mini_magick BUNDLE_WITHOUT="lint release" BUNDLE_JOBS=6
