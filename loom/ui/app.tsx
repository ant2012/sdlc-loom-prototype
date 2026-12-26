import '@fontsource-variable/geist/wght.css';
import '@fontsource-variable/geist-mono/wght.css';
import './style.css';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Building2, ChevronsUpDown, Flag, Inbox, Info, Monitor, Moon, Search, Sun, type LucideIcon } from 'lucide-react';
import { ThemeProvider, useTheme } from 'next-themes';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CommandGroup, CommandItem } from '@/components/ui/command';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Changed, copied, file, linkTo, Me, useApi, useKept, when } from '@/lib/api';
import { kindIcons } from '@/icons';
import { Failed, Finder, Mark, Person } from '@/parts';
import { Attention, Teams, waiting } from '@/pages/attention';
import { Company, OfKind, Thing } from '@/pages/company';
import { Needs, Points } from '@/pages/more';
import { Agents, AllTickets, Decisions, KnownGaps, Questions } from '@/pages/overview';
import { Proposal, Proposals } from '@/pages/proposal';
import { Scenario, Scenarios } from '@/pages/scenario';

const useHash = () => {
  const [hash, set] = useState(location.hash);
  useEffect(() => {
    const page = (hash: string) => hash.split('/').slice(0, 3).join('/');
    let last = location.hash;
    const change = () => {
      // Another version of the same item stays where the reader is.
      if (page(last) !== page(location.hash)) scrollTo(0, 0);
      last = location.hash;
      set(last);
    };
    addEventListener('hashchange', change);
    return () => removeEventListener('hashchange', change);
  }, []);
  return hash.replace(/^#\/?/, '').split('/');
};

const nav: [to: string, label: string, icon: LucideIcon][] = [
  ['', 'My attention', Inbox], ['teams', 'My teams', kindIcons.team!], ['needs', 'Needs', kindIcons.need!], ['proposals', 'Proposals', kindIcons.proposal!], ['scenarios', 'Scenarios', kindIcons.scenario!],
  ['points', 'Pointed out', Flag], ['company', 'Company', Building2],
];
const themes: [value: string, label: string, icon: LucideIcon][] = [['system', 'As the system', Monitor], ['light', 'Light', Sun], ['dark', 'Dark', Moon]];

function Menu({ page, count, name, choose }: { page: string; count: number; name: string; choose: () => void }) {
  const { setOpenMobile } = useSidebar();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader><SidebarMenu><SidebarMenuItem><SidebarMenuButton asChild size="lg"><a href="#/">
        <Mark className="size-8! shrink-0" />
        <span className="font-mono text-base font-semibold tracking-tight">Loom</span></a></SidebarMenuButton></SidebarMenuItem></SidebarMenu></SidebarHeader>
      <SidebarContent><SidebarGroup><SidebarGroupContent><SidebarMenu className="gap-1">{nav.map(([to, label, Icon]) => {
        const here = page === to || (to === 'company' && page === 'items');
        return (
          <SidebarMenuItem key={to}>
            <SidebarMenuButton asChild isActive={here} tooltip={label} className="data-active:[&>svg]:text-link"><a href={`#/${to}`} aria-current={here ? 'page' : undefined} onClick={() => setOpenMobile(false)}><Icon /><span>{label}</span></a></SidebarMenuButton>
            {!to && count > 0 && <SidebarMenuBadge className="bg-primary font-mono text-primary-foreground!">{count}</SidebarMenuBadge>}
          </SidebarMenuItem>
        );
      })}</SidebarMenu></SidebarGroupContent></SidebarGroup></SidebarContent>
      <SidebarFooter><SidebarMenu><SidebarMenuItem><SidebarMenuButton size="lg" tooltip={`You are ${name}`} onClick={choose} aria-label={`You are ${name}. Choose another person`}>
        <Person name={name} /><span className="grid flex-1 leading-tight"><span className="text-xs text-muted-foreground">You are</span><span className="truncate font-medium">{name}</span></span><ChevronsUpDown className="ml-auto" />
      </SidebarMenuButton></SidebarMenuItem></SidebarMenu></SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/** Says what a visitor of the copy is looking at. */
const Copied = ({ at }: { at: string }) => (
  <Alert role="note" className="rounded-none border-0 border-b bg-muted px-4 md:px-8"><Info /><AlertDescription className="text-[13px] [&_a]:no-underline"><p>A read-only copy from {when(at)}. It describes <a className="text-link hover:underline" href="https://github.com/solidusio/solidus/tree/v3.2.0">Solidus 3.2.0</a>, mostly from reading its code. The company and its people are invented. <a className="text-link hover:underline" href="https://github.com/ant2012/sdlc-loom-prototype">About this prototype</a></p></AlertDescription></Alert>
);

function App({ copy }: { copy?: { at: string; person: string } }) {
  const [page = '', id, version] = useHash();
  const [me, setMe] = useKept('loom-me', copy?.person ?? 'PE-1');
  const [choosing, setChoosing] = useState(false);
  const [searching, setSearching] = useState(false);
  const { theme = 'system', setTheme } = useTheme();
  const mine = useApi(`/attention/${me}`, me);
  useEffect(() => {
    const press = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setSearching((s) => !s); } };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, []);
  // The count follows navigation and every action.
  useEffect(() => { mine.reload(); }, [page, id]);
  const name = mine.data?.for.name ?? me;
  const go = (hash: string) => { location.hash = hash; setSearching(false); };
  const Now = themes.find(([t]) => t === theme)![2];
  return (
    <Me value={me}><Changed value={mine.reload}>
      <SidebarProvider>
        <Menu page={page} count={mine.data ? waiting(mine.data) : 0} name={name} choose={() => setChoosing(true)} />
        <SidebarInset className="min-w-0">
          <div className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur">
            <SidebarTrigger />
            <Button variant="outline" className="ml-auto w-9 justify-start text-muted-foreground sm:w-56" onClick={() => setSearching(true)} aria-label="Go to"><Search /><span className="max-sm:hidden">Go to…</span><Kbd className="ml-auto max-sm:hidden">⌘K</Kbd></Button>
            <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Colors"><Now /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end"><DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>{themes.map(([t, label, Icon]) => <DropdownMenuRadioItem key={t} value={t}><Icon />{label}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></DropdownMenuContent></DropdownMenu>
          </div>
          {copy && <Copied at={copy.at} />}
          <div key={`${page}/${id}/${me}`} className="mx-auto w-full max-w-6xl px-4 pt-8 pb-24 md:px-8">
            {page === 'scenarios' ? (id && id !== 'looks-wrong' ? <Scenario id={id} proposal={version} /> : <Scenarios />)
              : page === 'proposals' ? (id ? <Proposal id={id} /> : <Proposals />)
                : page === 'items' && id ? <Thing id={id} />
                  : page === 'company' ? (id === 'questions' ? <Questions /> : id === 'known-gaps' ? <KnownGaps /> : id === 'decisions' ? <Decisions /> : id === 'tickets' ? <AllTickets /> : id === 'agents' ? <Agents /> : id === 'all' && version && version in kindIcons ? <OfKind key={version} kind={version} /> : <Company />) : page === 'teams' ? <Teams /> : page === 'needs' ? <Needs /> : page === 'points' ? <Points /> : page === '' ? <Attention /> : <Failed>There is nothing at this address. Use the menu or the search.</Failed>}
          </div>
        </SidebarInset>
      </SidebarProvider>
      <Finder open={searching} label="Go to a scenario, proposal, team, module…" pick={(i) => go(linkTo(i.id))} close={() => setSearching(false)}>
        <CommandGroup heading="Pages">{nav.map(([to, label, Icon]) => <CommandItem key={to} value={`page ${label}`} onSelect={() => go(`#/${to}`)}><Icon />{label}</CommandItem>)}</CommandGroup>
      </Finder>
      <Finder open={choosing} kind="person" label="Who are you?" pick={(p) => setMe(p.id)} close={() => setChoosing(false)} />
      <Toaster position="bottom-right" />
    </Changed></Me>
  );
}

const copy = copied ? await file('about') : undefined;
createRoot(document.getElementById('root')!).render(
  <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange storageKey="loom-colors"><TooltipProvider><App copy={copy} /></TooltipProvider></ThemeProvider>,
);
