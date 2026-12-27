# The shop: Solidus 3.2.0 with SQLite and a few products. Libraries are held at versions that work with it.
FROM ruby:3.1
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends libsqlite3-dev imagemagick && rm -rf /var/lib/apt/lists/*
WORKDIR /shop
COPY Gemfile ./
RUN bundle config set --local jobs 4 && bundle install --quiet
COPY shop.rb config.ru ./
ENV RAILS_ENV=test RAILS_LOG_TO_STDOUT=1
EXPOSE 3000
CMD ["bundle", "exec", "puma", "--port", "3000", "--threads", "1:1", "--silent"]
