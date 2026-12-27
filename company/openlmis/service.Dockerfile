# The services of OpenLMIS are published for Intel only, but they are Java and JavaScript.
# So this takes their files, and runs them with the same versions of both, made for this computer.
ARG PUBLISHED
FROM --platform=linux/amd64 ${PUBLISHED} AS published
RUN mkdir -p /demo-data
# One JavaScript module is compiled.
FROM alpine:3.13 AS modules
RUN apk add --no-cache g++ make nodejs npm python3
COPY --from=published /package.json /
COPY --from=published /node_modules /node_modules
RUN npm rebuild --build-from-source deasync && node -e "require('deasync')"
FROM alpine:3.13
RUN apk add --no-cache bash nodejs openjdk8 postgresql-client
COPY --from=published /run.sh /wait-for-postgres.sh /package.json /service.jar /
COPY --from=modules /node_modules /node_modules
COPY --from=published /consul /consul
COPY --from=published /schema /schema
COPY --from=published /demo-data /demo-data
EXPOSE 8080
CMD ["./run.sh"]
