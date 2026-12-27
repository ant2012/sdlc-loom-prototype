# The gateway of OpenLMIS with a newer consul-template: the one inside crashes on Apple computers.
FROM --platform=linux/amd64 hashicorp/consul-template:0.39.1 AS ct
FROM --platform=linux/amd64 openlmis/nginx:v7.1
COPY --from=ct /bin/consul-template /tmp/ct
RUN cp /tmp/ct "$(which consul-template)" && consul-template -v
RUN sed -i "s/-consul \"/-consul-addr \"/" /home/run.sh
