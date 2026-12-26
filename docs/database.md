# Database

<!-- Generated from the tables. Do not edit: run `npm run db:diagram` in loom/. -->

Every table and column. For the ideas behind them, start with the [model](model.md). [schema.sql](../loom/db/schema.sql) creates the tables and marks what the concept does not have. [rules.sql](../loom/db/rules.sql) holds the views, and what may never change.

`version_search` and `version_alike` are only an index of the text. Most other tables have an `event_id`: the action that created the row, who did it, and for whom. These links are left out of the diagrams.

- `approval_answer`: approved, objected
- `behavior_kind`: existing, changed
- `change_kind`: add, change, retire, join, leave, move, contract, withdraw
- `contract_kind`: api, event
- `finding_kind`: overlap, contradiction, incomplete, question
- `finding_state`: open, resolved, dismissed
- `impact_result`: affected, not_affected, cannot_tell
- `message_kind`: question, answer, opinion
- `proposal_state`: draft, open, agreed, withdrawn
- `responsibility_kind`: owns, delivers
- `team_type`: dev, business_ops

## Products and business processes

What the company sells, and the work behind it.

```mermaid
erDiagram
    product ||--o{ audience : product_id
    business_process |o--o{ business_process : parent_process_id
    business_process ||--o{ process_product : business_process_id
    product ||--o{ process_product : product_id
    business_domain ||--o{ product : business_domain_id
    product ||--o{ product_sold_with : dependent_product_id
    product ||--o{ product_sold_with : parent_product_id
    business_domain {
        text id PK
        text name
        text description
        bool fictional
        int8 event_id FK
    }
    product {
        text id PK
        text business_domain_id FK
        text name
        text description
        bool fictional
        int8 event_id FK
    }
    product_sold_with {
        text dependent_product_id PK, FK
        text parent_product_id PK, FK
        int8 event_id FK
    }
    process_product {
        text business_process_id PK, FK
        text product_id PK, FK
        int8 event_id FK
    }
    business_process {
        text id PK
        text parent_process_id FK "optional"
        int4 position "optional"
        text name
        text description
        bool fictional
        int8 event_id FK
    }
    audience {
        text id PK
        text product_id FK
        text users
        bool is_everyone
        text description
        bool fictional
        int8 event_id FK
    }
```

## Systems

What a module needs from others is recorded for each of its versions.

```mermaid
erDiagram
    module ||--o{ contract : module_id
    module_version ||--o{ contract_use : module_version_id
    contract_version ||--o{ contract_use : contract_version_id
    contract ||--o{ contract_version : contract_id
    module_version |o--o{ contract_version : added_in_id
    module_version |o--o{ contract_version : dropped_in_id
    system ||--o{ module : system_id
    module_version ||--o{ module_dependency : module_version_id
    module ||--o{ module_dependency : depends_on_module_id
    module ||--o{ module_version : module_id
    business_process |o--o{ uncovered_part : business_process_id
    module |o--o{ uncovered_part : module_id
    system {
        text id PK
        text name
        text description
        bool fictional
        int8 event_id FK
    }
    module {
        text id PK
        text system_id FK
        text name
        text description
        bool fictional
        int8 event_id FK
    }
    module_version {
        int8 id PK
        text module_id FK
        text name
        timestamptz released_at "optional"
        timestamptz out_of_production_at "optional"
        text changes
        int8 event_id FK
    }
    module_dependency {
        int8 module_version_id PK, FK
        text depends_on_module_id PK, FK
        int8 event_id FK
    }
    contract {
        text id PK
        text module_id FK
        contract_kind kind
        text name
        text description
        int8 event_id FK
    }
    contract_version {
        int8 id PK
        text contract_id FK
        int4 number
        text promise
        int8 added_in_id FK "optional"
        int8 dropped_in_id FK "optional"
        int8 event_id FK
    }
    contract_use {
        int8 module_version_id PK, FK
        int8 contract_version_id PK, FK
        int8 event_id FK
    }
    uncovered_part {
        int8 id PK
        text business_process_id FK "optional"
        text module_id FK "optional"
        text description
        int8 event_id FK
    }
```

## People

A person approves through a role in a team that owns or delivers something.

```mermaid
erDiagram
    person |o--o{ agent : person_id
    team |o--o{ agent : team_id
    team_member |o--o{ approval_delegation : from_team_member_id
    team_responsibility |o--o{ approval_delegation : team_responsibility_id
    person ||--o{ approval_delegation : to_person_id
    team ||--o{ stake : team_id
    business_process ||--o{ stake : business_process_id
    team |o--o{ team : parent_team_id
    team ||--o{ team_member : team_id
    person ||--o{ team_member : person_id
    role ||--o{ team_member : role_id
    team ||--o{ team_responsibility : team_id
    product |o--o{ team_responsibility : product_id
    business_process |o--o{ team_responsibility : business_process_id
    module |o--o{ team_responsibility : module_id
    person {
        text id PK
        text name
        text description
        bool fictional
        int8 event_id FK
    }
    team {
        text id PK
        text parent_team_id FK "optional"
        text name
        team_type type "optional"
        text description
        bool fictional
        int8 event_id FK
    }
    role {
        int8 id PK
        text name
        responsibility_kind approves_for "optional"
        int8 event_id FK
    }
    team_member {
        int8 id PK
        text team_id FK
        text person_id FK
        int8 role_id FK
        int8 event_id FK
    }
    team_responsibility {
        int8 id PK
        text team_id FK
        responsibility_kind kind
        text product_id FK "optional"
        text business_process_id FK "optional"
        text module_id FK "optional"
        timestamptz ended_at "optional"
        int8 event_id FK
    }
    stake {
        text team_id PK, FK
        text business_process_id PK, FK
        int8 event_id FK
    }
    approval_delegation {
        int8 id PK
        int8 from_team_member_id FK "optional"
        int8 team_responsibility_id FK "optional"
        text to_person_id FK
        timestamptz ended_at "optional"
        int8 event_id FK
    }
    agent {
        text id PK
        text name
        text person_id FK "optional"
        text team_id FK "optional"
        int8 event_id FK
    }
```

## Scenarios

A version consists of outcomes: the main one, and one for each variation. An outcome that stays the same belongs to several versions.

```mermaid
erDiagram
    outcome ||--o{ outcome_doubt : outcome_id
    person |o--o{ outcome_doubt : closed_by_id
    outcome ||--o{ outcome_product : outcome_id
    product ||--o{ outcome_product : product_id
    outcome ||--o{ outcome_source : outcome_id
    module_version |o--o{ outcome_source : module_version_id
    module |o--o{ outcome_source : other_module_id
    business_process ||--o{ process_scenario : business_process_id
    scenario ||--o{ process_scenario : scenario_id
    process_product ||--o{ process_scenario_product : business_process_id
    process_scenario ||--o{ process_scenario_product : business_process_id
    outcome ||--o{ proof : outcome_id
    scenario_version ||--o{ scenario_dependency : scenario_version_id
    scenario ||--o{ scenario_dependency : depends_on_scenario_id
    scenario ||--o{ scenario_version : scenario_id
    scenario_version |o--o{ scenario_version : previous_version_id
    scenario_version ||--o{ version_alike : version_a
    scenario_version ||--o{ version_alike : version_b
    scenario_version ||--o{ version_branch : scenario_version_id
    outcome ||--o{ version_branch : outcome_id
    scenario_version ||--o{ version_check : scenario_version_id
    scenario_version ||--o{ version_next : scenario_version_id
    scenario ||--o{ version_next : scenario_id
    scenario_version ||--o{ version_outcome : scenario_version_id
    outcome ||--o{ version_outcome : outcome_id
    scenario_version ||--o| version_search : scenario_version_id
    scenario_version ||--o{ version_step : scenario_version_id
    scenario {
        text id PK
        text name
        int8 event_id FK
    }
    scenario_version {
        int8 id PK
        text scenario_id FK
        int4 number "optional"
        int8 previous_version_id FK "optional"
        text name
        text situation
        int8 event_id FK
    }
    version_outcome {
        int8 scenario_version_id PK, FK
        int8 outcome_id PK, FK
        int4 position
    }
    outcome {
        int8 id PK
        text situation "optional"
        text expected_outcome
        int8 event_id FK
    }
    outcome_product {
        int8 outcome_id PK, FK
        text product_id PK, FK
    }
    outcome_source {
        int8 id PK
        int8 outcome_id FK
        text where_read
        int8 module_version_id FK "optional"
        text other_module_id FK "optional"
        text other_version
        text note
        int8 event_id FK
    }
    outcome_doubt {
        int8 id PK
        int8 outcome_id FK
        text why
        text closed_by_id FK "optional"
        text closed_reason "optional"
        int8 event_id FK
    }
    proof {
        int8 id PK
        int8 outcome_id FK
        text what_proves_it
        text how_obtained
        interval recheck_every "optional"
        interval due_after_start "optional"
        int8 event_id FK
    }
    process_scenario {
        text business_process_id PK, FK
        text scenario_id PK, FK
        int4 position "optional"
        int8 event_id FK
    }
    process_scenario_product {
        text business_process_id PK, FK
        text scenario_id PK
        text product_id PK
        int8 event_id FK
    }
    scenario_dependency {
        int8 scenario_version_id PK, FK
        text depends_on_scenario_id PK, FK
    }
    version_check {
        int8 scenario_version_id PK, FK
        text looked_for PK
        text found
    }
    version_step {
        int8 scenario_version_id PK, FK
        int4 position PK
        text who
        text does
        text receiver
        text source
    }
    version_branch {
        int8 scenario_version_id PK, FK
        int8 outcome_id PK, FK
        int4 at_step
        text goes
        int4 back_to "optional"
    }
    version_next {
        int8 scenario_version_id PK, FK
        text scenario_id PK, FK
        text condition PK
    }
    version_search {
        int8 scenario_version_id PK, FK
        text opening
        tsvector words
    }
    version_alike {
        int8 version_a PK, FK
        int8 version_b PK, FK
    }
```

## Proposals

Each line of a proposal is one change. What stands in the way is a finding.

```mermaid
erDiagram
    approver ||--o{ approval : approver_id
    person ||--o{ approval : given_by_id
    proposal ||--o{ approver : proposal_id
    person ||--o{ approver : person_id
    team_responsibility |o--o{ approver : team_responsibility_id
    person |o--o{ approver : asked_by_id
    proposal ||--o{ finding : proposal_id
    scenario |o--o{ finding : scenario_id
    scenario |o--o{ finding : other_scenario_id
    person |o--o{ finding : dismissed_by_id
    event |o--o{ finding : settled_event_id
    proposal ||--o{ impact : proposal_id
    scenario |o--o{ impact : scenario_id
    module |o--o{ impact : module_id
    impact ||--o{ impact_confirmation : impact_id
    person ||--o{ impact_confirmation : person_id
    person ||--o{ proposal : author_id
    agent |o--o{ proposal : drafted_by_agent_id
    proposal ||--o{ proposal_change : proposal_id
    scenario_version |o--o| proposal_change : scenario_version_id
    scenario |o--o{ proposal_change : scenario_id
    contract_version |o--o| proposal_change : contract_version_id
    proposal |o--o{ proposal_change : withdraws_proposal_id
    business_process |o--o{ proposal_change : business_process_id
    product |o--o{ proposal_change : product_id
    proposal_change ||--o{ proposal_change_module : proposal_change_id
    module ||--o{ proposal_change_module : module_id
    module_version |o--o{ proposal_change_module : implemented_in_id
    proposal {
        text id PK
        text title
        text author_id FK
        text drafted_by_agent_id FK "optional"
        proposal_state state
        int4 revision
        text rationale "optional"
        text rejected_alternatives "optional"
        timestamptz agreed_at "optional"
        text withdrawn_reason "optional"
        behavior_kind usual_behavior
        text source_base
        int8 event_id FK
    }
    proposal_change {
        int8 id PK
        text proposal_id FK
        change_kind kind
        behavior_kind behavior "optional"
        int8 scenario_version_id FK "optional"
        text scenario_id FK "optional"
        int8 contract_version_id FK "optional"
        text withdraws_proposal_id FK "optional"
        text business_process_id FK "optional"
        text product_id FK "optional"
        int4 batch_number "optional"
        int4 position "optional"
        text reason
        int4 revised_in
        bool rebased
        int8 event_id FK
    }
    proposal_change_module {
        int8 proposal_change_id PK, FK
        text module_id PK, FK
        int8 implemented_in_id FK "optional"
    }
    approver {
        int8 id PK
        text proposal_id FK
        text person_id FK
        int8 team_responsibility_id FK "optional"
        text asked_by_id FK "optional"
        timestamptz request_ended_at "optional"
        int8 event_id FK
    }
    approval {
        int8 id PK
        int8 approver_id FK
        text given_by_id FK
        approval_answer answer
        int4 proposal_revision
        text reason "optional"
        timestamptz given_at
        timestamptz withdrawn_at "optional"
        int8 event_id FK
    }
    impact {
        int8 id PK
        text proposal_id FK
        int4 proposal_revision
        text scenario_id FK "optional"
        text module_id FK "optional"
        impact_result result
        text reason
        int8 event_id FK
    }
    impact_confirmation {
        int8 impact_id PK, FK
        text person_id PK, FK
        int8 event_id FK
    }
    finding {
        int8 id PK
        text proposal_id FK
        finding_kind kind
        text scenario_id FK "optional"
        text other_scenario_id FK "optional"
        text description
        finding_state state
        text dismissed_by_id FK "optional"
        text dismissed_reason "optional"
        int4 dismissed_revision "optional"
        int8 settled_event_id FK "optional"
        int8 event_id FK
    }
```

## User needs

What teams and customers asked for. What became of it follows from the changes that answer it.

```mermaid
erDiagram
    team |o--o{ user_need : team_id
    person ||--o{ user_need : recorded_by_id
    user_need ||--o{ user_need_answer : user_need_id
    proposal_change ||--o{ user_need_answer : proposal_change_id
    user_need ||--o{ user_need_decline : user_need_id
    person ||--o{ user_need_decline : product_owner_id
    user_need ||--o{ user_need_process : user_need_id
    business_process ||--o{ user_need_process : business_process_id
    user_need ||--o{ user_need_relation : user_need_id
    user_need |o--o{ user_need_relation : other_need_id
    scenario |o--o{ user_need_relation : other_scenario_id
    user_need {
        text id PK
        text name
        text text
        text why
        text team_id FK "optional"
        text recorded_by_id FK
        timestamptz recorded_at
        int8 event_id FK
    }
    user_need_process {
        text user_need_id PK, FK
        text business_process_id PK, FK
        int8 event_id FK
    }
    user_need_decline {
        text user_need_id PK, FK
        text product_owner_id PK, FK
        text reason
        int8 event_id FK
    }
    user_need_answer {
        text user_need_id PK, FK
        int8 proposal_change_id PK, FK
        int8 event_id FK
    }
    user_need_relation {
        text user_need_id FK
        text other_need_id FK "optional"
        text other_scenario_id FK "optional"
        text kind
        text why
        int8 event_id FK
    }
```

## Delivery and evidence

Who has which version, and what was seen.

```mermaid
erDiagram
    proposal_change ||--o{ adoption : proposal_change_id
    team ||--o{ adoption : team_id
    person ||--o{ adoption : confirmed_by_id
    proof ||--o{ evidence : proof_id
    business_process ||--o{ evidence : business_process_id
    audience ||--o{ evidence : audience_id
    module_version |o--o{ evidence : module_version_id
    module_version |o--o{ evidence : outdated_by_id
    scenario |o--o{ evidence : conflicts_with_scenario_id
    scenario_version ||--o{ in_effect : scenario_version_id
    business_process ||--o{ in_effect : business_process_id
    audience ||--o{ in_effect : audience_id
    in_effect ||--o{ in_effect_module : in_effect_id
    module ||--o{ in_effect_module : module_id
    in_effect {
        int8 id PK
        int8 scenario_version_id FK
        text business_process_id FK
        text audience_id FK
        timestamptz started_at
        timestamptz ended_at "optional"
        text note
        int8 event_id FK
    }
    in_effect_module {
        int8 in_effect_id PK, FK
        text module_id PK, FK
    }
    adoption {
        int8 proposal_change_id PK, FK
        text team_id PK, FK
        text confirmed_by_id FK
        timestamptz confirmed_at
        int8 event_id FK
    }
    evidence {
        int8 id PK
        int8 proof_id FK
        text business_process_id FK
        text audience_id FK
        int8 module_version_id FK "optional"
        bool matches
        text where_observed
        timestamptz observed_at
        int8 outdated_by_id FK "optional"
        text conflicts_with_scenario_id FK "optional"
        text observed
        int8 event_id FK
    }
```

## Messages and work items

What people and agents said, what Loom told people, and what it has read from the work tracker. It changes nothing there.

```mermaid
erDiagram
    proposal ||--o{ message : proposal_id
    finding |o--o{ message : finding_id
    scenario |o--o{ message : scenario_id
    person |o--o{ message : person_id
    agent |o--o{ message : agent_id
    message |o--o{ message : replies_to_id
    message ||--o{ message_recipient : message_id
    person ||--o{ message_recipient : person_id
    person ||--o{ notification : person_id
    person |o--o{ ticket : needs_no_scenario_by_id
    team |o--o{ ticket : team_id
    ticket ||--o{ ticket_reference : ticket_id
    proposal_change |o--o{ ticket_reference : proposal_change_id
    scenario |o--o{ ticket_reference : scenario_id
    message {
        int8 id PK
        message_kind kind
        text proposal_id FK
        int8 finding_id FK "optional"
        text scenario_id FK "optional"
        text person_id FK "optional"
        text agent_id FK "optional"
        int8 replies_to_id FK "optional"
        text text
        timestamptz sent_at
        int8 event_id FK
    }
    message_recipient {
        int8 message_id PK, FK
        text person_id PK, FK
    }
    notification {
        int8 id PK
        text person_id FK
        text about
        text body
        timestamptz seen_at "optional"
        int8 event_id FK
    }
    ticket {
        int8 id PK
        text tracker_reference
        bool is_closed
        text needs_no_scenario_by_id FK "optional"
        text no_scenario_reason
        text title
        text url
        text team_id FK "optional"
        text differs
        int8 event_id FK
    }
    ticket_reference {
        int8 id PK
        int8 ticket_id FK
        int8 proposal_change_id FK "optional"
        text scenario_id FK "optional"
        int8 event_id FK
    }
```

## Actions

Who did what, and when.

```mermaid
erDiagram
    person |o--o{ event : person_id
    agent |o--o{ event : agent_id
    event {
        int8 id PK
        timestamptz at
        text person_id FK "optional"
        text agent_id FK "optional"
        text action
        text about "optional"
        jsonb detail
    }
```
