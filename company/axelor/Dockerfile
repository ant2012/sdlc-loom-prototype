# Axelor is published for Intel only, but it is Java. So this takes its files, and runs them with a Java that fits this computer.
FROM --platform=linux/amd64 axelor/aos-ce:v9.0.27 AS published
FROM eclipse-temurin:21-jdk
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends curl fontconfig fonts-dejavu-core locales postgresql-client tzdata \
  && rm -rf /var/lib/apt/lists/* && locale-gen en_US.UTF-8 \
  && (getent passwd 1000 | cut -d: -f1 | xargs -r userdel) && useradd --uid 1000 --create-home --shell /bin/bash axelor && install -d -o axelor -g axelor /data
ENV USER=axelor HOME=/home/axelor LANG=en_US.UTF-8 LANGUAGE=en_US:en LC_ALL=en_US.UTF-8 CATALINA_HOME=/home/axelor/tomcat CATALINA_BASE=/home/axelor/tomcat \
  CATALINA_OPTS=-server JAVA_OPTS="-Daxelor.ScriptCacheSize=500 -Daxelor.ScriptCacheExpireTime=10"
ENV PATH=/home/axelor/tomcat/bin:$PATH
COPY --from=published /usr/local/bin/docker-entrypoint.sh /usr/local/bin/
COPY --from=published /usr/local/bin/post-startup.d /usr/local/bin/post-startup.d
COPY --from=published --chown=axelor:axelor /home/axelor/tomcat /home/axelor/tomcat
USER axelor
WORKDIR /home/axelor/tomcat
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["start"]
