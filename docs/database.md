# Database

<!-- Generated from the tables. Do not edit: run `npm run db:diagram` in loom/. -->

Every table and column. For the ideas behind them, start with the [model](model.md). The tables are created by [schema.sql](../loom/db/schema.sql) and the files next to it.

`version_search` is only an index of the text. Every other table except `event` has an `event_id`: the action that created the row, who did it, and for whom. These links are left out of the diagrams.

- `item_kind`: domain, product, process, person, team, system, module, contract, scenario, need, proposal, decision, audience
- `link_kind`: parent_of, member_of, leads, approves, delivers, has_stake, serves, built_on, sold_with, consists_of, depends_on, exposes, uses, excused_from, other

## Items and links

Everything that can be linked or discussed is a row in `item`, and `kind` says what it is. **People and teams are items too**, so there is no table for them. Who leads, belongs to, approves, or delivers what is in `link`.

```mermaid
erDiagram
    item |o--o{ event : acts_for
    item |o--o{ event : about
    item ||--o{ link : from_id
    item ||--o{ link : to_id
    item ||--o{ uncovered_part : item_id
    item {
        text id PK
        item_kind kind
        text name
        text description
        bool fictional
        text team_type "optional"
        int8 event_id FK
    }
    link {
        int8 id PK
        link_kind kind
        text from_id FK
        text to_id FK
        int8 event_id FK
        int8 ended_event FK "optional"
        text label
    }
    uncovered_part {
        int8 id PK
        text item_id FK
        text description
        int8 event_id FK
    }
    event {
        int8 id PK
        timestamptz at
        text agent "optional"
        text acts_for FK "optional"
        text action
        text about FK "optional"
        jsonb detail
    }
```

## Scenarios

The scenario itself is an item. Its content is in versions, and a version consists of statements.

```mermaid
erDiagram
    statement ||--o{ evidence : statement_id
    item |o--o{ evidence : module_id
    item |o--o{ evidence : for_item
    item ||--o{ looks_wrong : scenario_id
    statement ||--o{ looks_wrong : statement_id
    looks_wrong ||--o| looks_wrong_closing : mark_id
    item |o--o{ statement : product_id
    item ||--o{ version : scenario_id
    proposal ||--o{ version : proposal_id
    version |o--o{ version : based_on
    version ||--o{ version_alike : version_a
    version ||--o{ version_alike : version_b
    version ||--o{ version_branch : version_id
    statement ||--o{ version_branch : statement_id
    version ||--o{ version_check : version_id
    version ||--o{ version_link : version_id
    item ||--o{ version_link : item_id
    version ||--o{ version_next : version_id
    item ||--o{ version_next : scenario_id
    version ||--o| version_search : version_id
    version ||--o{ version_state : version_id
    version ||--o{ version_statement : version_id
    statement ||--o{ version_statement : statement_id
    version ||--o{ version_step : version_id
    version {
        int8 id PK
        text scenario_id FK
        text proposal_id FK
        int8 based_on FK "optional"
        text title
        text situation
        int8 event_id FK
    }
    version_link {
        int8 version_id PK, FK
        text kind PK
        text item_id PK, FK
        int4 position
    }
    version_state {
        int8 id PK
        int8 version_id FK
        text state
        int8 event_id FK
    }
    statement {
        int8 id PK
        text condition
        text result
        text proof
        bool manual
        text recheck
        text product_id FK "optional"
        int8 event_id FK
        date expected_by "optional"
    }
    version_statement {
        int8 version_id PK, FK
        int8 statement_id PK, FK
        text key
        int4 position
    }
    version_check {
        int8 version_id PK, FK
        text looked_for PK
        text finding
    }
    version_step {
        int8 version_id PK, FK
        int4 position PK
        text who
        text does
        text receiver
        text source
    }
    version_branch {
        int8 version_id PK, FK
        int8 statement_id PK, FK
        int4 at_step
        text goes
        int4 back_to "optional"
    }
    version_next {
        int8 version_id PK, FK
        text scenario_id PK, FK
        text condition PK
    }
    evidence {
        int8 id PK
        int8 statement_id FK
        text module_id FK "optional"
        text kind
        text reference
        text result
        text observed
        text seen_on
        int8 event_id FK
        text for_item FK "optional"
    }
    looks_wrong {
        int8 id PK
        text scenario_id FK
        int8 statement_id FK
        text why
        int8 event_id FK
    }
    looks_wrong_closing {
        int8 mark_id PK, FK
        text note
        int8 event_id FK
    }
    version_search {
        int8 version_id PK, FK
        text opening
        tsvector words
    }
    version_alike {
        int8 version_a PK, FK
        int8 version_b PK, FK
    }
```

## Proposals and decisions

`person_id` is always an item of the kind `person`.

```mermaid
erDiagram
    proposal ||--o{ approval : proposal_id
    item ||--o{ approval : person_id
    item ||--o| decision : id
    proposal ||--o{ decision : proposal_id
    decision ||--o{ decision_version : decision_id
    version ||--o{ decision_version : version_id
    proposal ||--o{ impact : proposal_id
    item ||--o{ impact : scenario_id
    impact ||--o{ impact_confirmation : impact_id
    item ||--o{ impact_confirmation : person_id
    item ||--o{ overlap_dismissal : scenario_a
    item ||--o{ overlap_dismissal : scenario_b
    item ||--o{ overlap_dismissal : person_id
    item ||--o| proposal : id
    proposal |o--o{ proposal : rollout_of
    proposal ||--o{ proposal_item : proposal_id
    item ||--o{ proposal_item : scenario_id
    proposal ||--o{ proposal_need : proposal_id
    need ||--o{ proposal_need : need_id
    proposal {
        text id PK, FK
        text scenario_kind
        text why
        text alternatives
        text revisit
        text state
        text state_reason
        int4 revision
        int8 event_id FK
        bool batch
        text rollout_of FK "optional"
        text running_rollout "optional"
        text ends_when
        date ends_on "optional"
        date revisit_on "optional"
        text overlap
        text source_base
    }
    proposal_item {
        int8 id PK
        text proposal_id FK
        text scenario_id FK
        text action
        text reason
        int8 event_id FK
        int8 dropped_event FK "optional"
    }
    proposal_need {
        text proposal_id PK, FK
        text need_id PK, FK
        int8 event_id FK
    }
    impact {
        int8 id PK
        text proposal_id FK
        int4 revision
        text scenario_id FK
        text answer
        text effect "optional"
        text reason
        int8 event_id FK
    }
    impact_confirmation {
        int8 impact_id PK, FK
        text person_id PK, FK
        int8 event_id FK
    }
    approval {
        int8 id PK
        text proposal_id FK
        int4 revision
        text person_id FK
        text answer
        text reason
        int8 event_id FK
    }
    overlap_dismissal {
        text scenario_a PK, FK
        text scenario_b PK, FK
        text person_id FK
        text reason
        int8 event_id FK
    }
    decision {
        text id PK, FK
        text proposal_id FK
        int4 revision
        text choice
        text why
        text alternatives
        text revisit
        int8 event_id FK
    }
    decision_version {
        text decision_id PK, FK
        int8 version_id PK, FK
        int4 number
    }
```

## User needs

What stakeholders asked for, and what an owner answered. What became of a need follows from the proposals that answer it.

```mermaid
erDiagram
    item ||--o| need : id
    item ||--o{ need : stakeholder
    item |o--o{ need : about
    need ||--o{ need_answer : need_id
    item ||--o{ need_answer : person_id
    item |o--o{ need_answer : scenario_id
    need ||--o{ need_link : need_id
    item ||--o{ need_link : other_id
    need {
        text id PK, FK
        text stakeholder FK
        text words
        text why
        int8 event_id FK
        text about FK "optional"
    }
    need_answer {
        int8 id PK
        text need_id FK
        text person_id FK
        text answer
        text scenario_id FK "optional"
        text reason
        int8 event_id FK
    }
    need_link {
        text need_id PK, FK
        text other_id PK, FK
        text kind
        text why
        int8 event_id FK
    }
```

## People and messages

Who approves for whom, who was asked, and what people and Loom said about an item.

```mermaid
erDiagram
    item ||--o{ delegation : from_person
    item ||--o{ delegation : to_person
    item ||--o{ delegation : item_id
    item ||--o{ message : about
    item |o--o{ message : asked_to
    message |o--o{ message : reply_to
    proposal |o--o{ message : proposal_id
    item ||--o{ notification : person_id
    item ||--o{ notification : about
    item ||--o{ point_dismissal : scenario_id
    item ||--o{ point_dismissal : person_id
    message ||--o| question_closing : question_id
    proposal ||--o{ request : proposal_id
    item ||--o{ request : person_id
    item ||--o{ request : asked_by
    delegation {
        int8 id PK
        text from_person FK
        text to_person FK
        text item_id FK
        int8 event_id FK
        int8 ended_event FK "optional"
    }
    request {
        int8 id PK
        text proposal_id FK
        text person_id FK
        text asked_by FK
        text what
        int8 event_id FK
        int8 ended_event FK "optional"
    }
    message {
        int8 id PK
        text about FK
        text kind
        text body
        text asked_to FK "optional"
        int8 reply_to FK "optional"
        int8 event_id FK
        text proposal_id FK "optional"
    }
    question_closing {
        int8 question_id PK, FK
        text how
        text note
        int8 event_id FK
    }
    notification {
        int8 id PK
        text person_id FK
        text about FK
        text body
        int8 event_id FK
        timestamptz seen_at "optional"
    }
    point_dismissal {
        text scenario_id PK, FK
        text point PK
        text person_id FK
        text reason
        int8 event_id FK
    }
```

## Delivery

Who gets which version, and what modules and teams have done for it. Audiences are items.

```mermaid
erDiagram
    version ||--o{ adoption : version_id
    item ||--o{ adoption : team_id
    item ||--o{ adoption : person_id
    version ||--o{ conflict : version_a
    version ||--o{ conflict : version_b
    decision ||--o{ decision_review : decision_id
    item ||--o{ decision_review : person_id
    version ||--o{ implementation : version_id
    module_version ||--o{ implementation : module_version_id
    item ||--o| leftover : scenario_id
    event |o--o{ leftover : removed_event
    item ||--o{ module_version : module_id
    event |o--o{ module_version : released_event
    module_version ||--o{ module_version_effect : module_version_id
    item ||--o{ module_version_effect : scenario_id
    proposal ||--o{ rollout_step : proposal_id
    item |o--o{ rollout_step : audience_id
    version ||--o{ switch : version_id
    item |o--o{ switch : audience_id
    proposal ||--o{ withdrawal : proposal_id
    item ||--o{ withdrawal : person_id
    rollout_step {
        text proposal_id PK, FK
        int4 revision PK
        int4 position PK
        text audience_id FK "optional"
        bool pilot
        int8 event_id FK
    }
    switch {
        int8 id PK
        int8 version_id FK
        text audience_id FK "optional"
        bool is_on
        text note
        int8 event_id FK
    }
    module_version {
        int8 id PK
        text module_id FK
        text name
        text changes
        int8 event_id FK
        int8 released_event FK "optional"
    }
    module_version_effect {
        int8 module_version_id PK, FK
        text scenario_id PK, FK
        text answer
        text reason
        int8 event_id FK
    }
    implementation {
        int8 version_id PK, FK
        int8 module_version_id PK, FK
        int8 event_id FK
    }
    adoption {
        int8 version_id PK, FK
        text team_id PK, FK
        text person_id FK
        int8 event_id FK
    }
    leftover {
        text scenario_id PK, FK
        int8 event_id FK
        int8 removed_event FK "optional"
    }
    withdrawal {
        text proposal_id PK, FK
        text person_id PK, FK
        text reason
        int8 event_id FK
    }
    decision_review {
        int8 id PK
        text decision_id FK
        text person_id FK
        text note
        text revisit
        date revisit_on "optional"
        int8 event_id FK
    }
    conflict {
        int8 id PK
        int8 version_a FK
        int8 version_b FK
        text why
        int8 event_id FK
        int8 ended_event FK "optional"
        text note
    }
```

## Contracts

What modules promise each other. The contract itself is an item.

```mermaid
erDiagram
    proposal ||--o{ contract_change : proposal_id
    item ||--o{ contract_change : contract_id
    contract_change ||--o{ contract_effect : change_id
    item ||--o{ contract_effect : module_id
    item |o--o{ contract_effect : confirmed_by
    contract_version ||--o{ contract_use : contract_version_id
    item ||--o{ contract_use : module_id
    item ||--o{ contract_version : contract_id
    proposal |o--o{ contract_version : proposal_id
    event |o--o{ contract_version : removed_event
    contract_version {
        int8 id PK
        text contract_id FK
        text name
        text promise
        text proposal_id FK "optional"
        int8 event_id FK
        int8 removed_event FK "optional"
    }
    contract_use {
        int8 contract_version_id FK
        text module_id FK
        int8 event_id FK
        int8 ended_event FK "optional"
    }
    contract_change {
        int8 id PK
        text proposal_id FK
        text contract_id FK
        text name
        text promise
        text why
        int8 event_id FK
        int8 dropped_event FK "optional"
    }
    contract_effect {
        int8 id PK
        int8 change_id FK
        text module_id FK
        text answer
        text reason
        text confirmed_by FK "optional"
        int8 event_id FK
    }
```

## Work tracker

What Loom has read. It changes nothing there.

```mermaid
erDiagram
    item |o--o{ ticket : team_id
    ticket ||--o{ ticket_reference : ticket_id
    item ||--o{ ticket_reference : item_id
    version |o--o{ ticket_reference : version_id
    ticket ||--o| ticket_without_scenario : ticket_id
    item ||--o{ ticket_without_scenario : person_id
    ticket {
        text id PK
        text title
        text url
        text state
        text team_id FK "optional"
        bool removes_leftover
        text differs
        int8 event_id FK
    }
    ticket_reference {
        text ticket_id PK, FK
        text item_id PK, FK
        int8 version_id FK "optional"
        int8 event_id FK
    }
    ticket_without_scenario {
        text ticket_id PK, FK
        text person_id FK
        text reason
        int8 event_id FK
    }
```
