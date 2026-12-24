-- What a conversation about a scenario is about more closely. Can be run again.

-- With a proposal, it is about the scenario as this proposal would change it, over all its revisions.
alter table message add column if not exists proposal_id text references proposal;
create index if not exists message_proposal on message (proposal_id);
