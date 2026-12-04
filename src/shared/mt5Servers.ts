// Searchable MT5 server directory. MT5 publishes no public server list and no way to ask a server which password
// types it issues, so this is a hint layer: matching by name, plus "verified" flags that come from real successful
// logins (kept by the registry). Nothing here is treated as a guarantee.

export type PasswordKind = 'investor' | 'master';

export interface ServerProfile {
  id: string;
  firm: string;
  kind: 'prop-firm' | 'broker' | 'demo';
  /** Lower-case fragments of the server name. */
  match: string[];
  /** Server names we have seen or been given; free text is always accepted too. */
  knownServers: string[];
  investorPassword: 'usually' | 'varies' | 'unknown';
  notes: string[];
}

export const SERVER_DIRECTORY: ServerProfile[] = [
  {
    id: 'fundingpips', firm: 'FundingPips', kind: 'prop-firm', match: ['fundingpips'],
    knownServers: ['FundingPips-SIM1'],
    investorPassword: 'varies',
    notes: ['Challenge accounts are often simulated; the dashboard shows the login and passwords.', 'A breached or expired account stops accepting logins.'],
  },
  {
    id: 'fundednext', firm: 'FundedNext', kind: 'prop-firm', match: ['fundednext'],
    knownServers: [],
    investorPassword: 'varies',
    notes: ['Copy the exact server name from your FundedNext credentials email.'],
  },
  {
    id: 'pepperstone', firm: 'Pepperstone', kind: 'broker', match: ['pepperstone'],
    knownServers: [],
    investorPassword: 'usually',
    notes: ['Live and demo accounts use different server names; copy yours from the welcome email.'],
  },
  {
    id: 'icmarkets', firm: 'IC Markets', kind: 'broker', match: ['icmarkets', 'ic markets'],
    knownServers: [],
    investorPassword: 'usually',
    notes: ['Server names include a number that is specific to your account.'],
  },
  {
    id: 'metaquotes', firm: 'MetaQuotes Demo', kind: 'demo', match: ['metaquotes'],
    knownServers: ['MetaQuotes-Demo'],
    investorPassword: 'usually',
    notes: ['Public demo server; good for testing the connection.'],
  },
];

export interface ServerDetection {
  profile: ServerProfile | null;
  /** 'exact' = in knownServers, 'prefix' = name fragment matched, 'none' = unknown (manual entry still works). */
  confidence: 'exact' | 'prefix' | 'none';
  guidance: string[];
}

export function detectServer(serverName: string): ServerDetection {
  const name = serverName.trim().toLowerCase();
  if (!name) return { profile: null, confidence: 'none', guidance: [] };
  const exact = SERVER_DIRECTORY.find((p) => p.knownServers.some((s) => s.toLowerCase() === name));
  const hit = exact ?? SERVER_DIRECTORY.find((p) => p.match.some((m) => name.includes(m)));
  if (!hit) {
    return {
      profile: null, confidence: 'none',
      guidance: [
        'We do not recognise this server. That is fine: enter it exactly as your broker shows it.',
        'CurrencyFied cannot tell in advance whether it issues an Investor password; the connection test will find out.',
      ],
    };
  }
  const inv =
    hit.investorPassword === 'usually' ? 'This provider normally issues an Investor (read-only) password.'
    : hit.investorPassword === 'varies' ? 'Investor passwords vary by account type; look for one in your dashboard.'
    : 'We do not know whether this provider issues an Investor password.';
  return { profile: hit, confidence: exact ? 'exact' : 'prefix', guidance: [inv, ...hit.notes] };
}

export function searchServers(query: string): Array<{ server: string; firm: string; kind: ServerProfile['kind'] }> {
  const q = query.trim().toLowerCase();
  const out: Array<{ server: string; firm: string; kind: ServerProfile['kind'] }> = [];
  for (const p of SERVER_DIRECTORY) {
    const firmHit = !q || p.firm.toLowerCase().includes(q) || p.match.some((m) => m.includes(q));
    for (const s of p.knownServers) {
      if (firmHit || s.toLowerCase().includes(q)) out.push({ server: s, firm: p.firm, kind: p.kind });
    }
    if (!p.knownServers.length && firmHit && q) out.push({ server: `${p.firm} (enter your exact server name)`, firm: p.firm, kind: p.kind });
  }
  return out;
}
