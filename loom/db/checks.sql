-- What the author of a scenario looked for, case by case. Can be run again on an existing database.

create table if not exists version_check (
  version_id bigint not null references version,
  looked_for text not null check (looked_for in ('refused', 'failed', 'repeated', 'late', 'partly', 'who', 'settings', 'afterwards')),
  finding    text not null check (finding <> ''),
  primary key (version_id, looked_for)
);
create or replace trigger history before update or delete on version_check for each row execute function refuse_change();

-- Where the sources of a proposal are, so that each of them can be given as a path.
alter table proposal add column if not exists source_base text not null default '';
