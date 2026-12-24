// What each icon means. One icon stands for the same thing everywhere, always next to its word, never instead of it.
import {
  Archive, BadgeCheck, BookOpen, CalendarX, Check, CheckCheck, CircleAlert, CircleCheck, CircleQuestionMark, CircleSlash, CircleX, Clapperboard, Clock, CornerUpRight, Crown, EqualNot, EyeOff,
  FastForward, Flag, Gavel, Ghost, Hand, Handshake, History, Hourglass, Layers, Lightbulb, Map as MapIcon, Minus, Package, PencilLine, Plug, Plus, PowerOff, Puzzle, RefreshCw, Rocket,
  Server, ShieldCheck, Swords, Target, ThumbsDown, ThumbsUp, Ticket, TicketX, Undo2, Unplug, User, Users, UserX, Workflow, Zap, type LucideIcon,
} from 'lucide-react';
import { cn } from 'cn';

/** The kinds of items. */
export const kindIcons: Record<string, LucideIcon> = {
  scenario: Clapperboard, proposal: Lightbulb, decision: Gavel, need: Hand, domain: MapIcon, product: Package, process: Workflow,
  person: User, team: Users, system: Server, module: Puzzle, contract: Plug, audience: Target,
};
const prefixes: Record<string, string> = {
  SC: 'scenario', PP: 'proposal', DE: 'decision', UN: 'need', DO: 'domain', PD: 'product', BP: 'process', PE: 'person', TE: 'team', SY: 'system', MO: 'module', CO: 'contract', AU: 'audience',
};
/** The icon of an item, by its ID or a link to it. */
export const iconOf = (text: string): LucideIcon | undefined => kindIcons[prefixes[/(?:^|\/)([A-Z]{2})-\d+/.exec(text)?.[1] ?? '']!];

/** Where something stands: versions, proposals, approvals, needs, questions, and evidence. */
export const stateIcons: Record<string, LucideIcon> = {
  // Versions, proposals, and decisions
  draft: PencilLine, open: Hourglass, proposed: Lightbulb, agreed: Handshake, in_effect: CircleCheck, superseded: History, overtaken: FastForward,
  retired: Archive, switched_off: PowerOff, withdrawn: Undo2, 'given up': CircleSlash, ready: CheckCheck, verified: BadgeCheck, released: Rocket, adopted: Users,
  // Approvals and impact
  approved: ThumbsUp, objected: ThumbsDown, missing: Hourglass, affected: Zap, not_affected: ShieldCheck, cannot_tell: CircleQuestionMark, not_assessed: EyeOff,
  // Needs and questions
  unanswered: CircleQuestionMark, answered_by_scenario: Clapperboard, declined: CircleX, answered: Check, answered_in_scenario: Clapperboard, does_not_matter: Minus, moved: CornerUpRight,
  // Evidence
  closed: Check, matches: Check, differs: EqualNot, full: BadgeCheck, from_source: BookOpen, none: CircleAlert, contradicted: EqualNot, outdated: RefreshCw,
  // What a proposal does to a scenario
  add: Plus, change: PencilLine, retire: Archive, existing: BookOpen, rollout: Rocket,
  // The place of a person in a team
  lead: Crown,
};

/** What Loom points out. */
export const pointIcons: Record<string, LucideIcon> = {
  drift: EqualNot, renew_evidence: RefreshCw, evidence_overdue: Clock, conflict: Swords, not_ready: CircleAlert, beyond_rollout: Target, switched_off: PowerOff, rollout_overdue: Clock,
  batch_apart: Layers, not_proven: ShieldCheck, leftover_code: Ghost, revisit_decision: Gavel, old_contract: Unplug, need_unanswered: CircleQuestionMark, need_contradicts: Swords,
  no_ticket: TicketX, ticket_differs: Ticket, ticket_outdated: CalendarX, closed_unproven: CircleAlert, work_without_scenario: Ticket, nobody_responsible: UserX,
};
export const pointIcon = (kind: string) => pointIcons[kind] ?? Flag;

/** Quiet, for a name in a list. Screen readers skip it, because the word is there too. */
export const Glyph = ({ is: Icon, className }: { is?: LucideIcon; className?: string }) => Icon && <Icon aria-hidden="true" className={cn('size-4 shrink-0 text-muted-foreground', className)} />;
