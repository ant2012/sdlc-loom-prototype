-- Added after the tables, also to a database that exists already.

-- To find the history of one item among all actions.
create index if not exists event_about on event (about);
create index if not exists event_scenario on event (upper(detail->>'scenario'));
create index if not exists event_action on event (action);
create index if not exists event_agent on event (agent_id);
