FROM python:3.12-alpine
RUN apk add --no-cache postgresql-client
ARG RELEASE_SHA
ENV APP_RELEASE=$RELEASE_SHA
WORKDIR /fixture
COPY scripts/server/guarded_fixture/entrypoint.sh scripts/server/guarded_fixture/http_api.py ./
COPY backend/sql/apply_release.sql ./
COPY scripts/server/guarded_fixture/schema.sql scripts/server/guarded_fixture/kazakh_translations.sql scripts/server/guarded_fixture/ui_text_catalog.sql ./
RUN chmod +x /fixture/entrypoint.sh
ENTRYPOINT ["/fixture/entrypoint.sh"]
CMD ["api"]
