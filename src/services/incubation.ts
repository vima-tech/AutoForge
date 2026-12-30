export const requirement = {
  id: '',
  domain: '',
  disposition: '',
  version: '',
  environment: '',
  points: [] as string[],
  source: '',
  text: '',
  ac: '',
  role: '',
  entry: '',
  negative: '',
  scene: '',
  question: '',
  note: '',
  status: '',
  declared: [] as string[],
  excluded: '',
  locked: false,
};
export const pack = {
  id: '',
  title: '',
  points: [] as string[],
  replaces: false,
  requirements: [] as string[],
  joint: [] as string[],
  depends: [] as string[],
  verified: [] as string[],
  completion_depends: [] as string[],
  status: '',
  blocker: '',
  site: '',
  detail: '',
  boundary: '',
  hold: '',
  locked: false,
  paused: false,
  parent: '',
};
export const source = {
  id: '',
  kind: '资料',
  position: '',
  text: '',
  refs: [] as string[],
  resolution: '',
  supersedes: '',
};
export const evidence = {
  target: '',
  point: '',
  kind: 'software',
  result: 'pending',
  role: '',
  environment: '',
  version: '',
  actual: '',
  stamp: '',
  at: '',
};
export type Requirement = typeof requirement;
export type Pack = typeof pack;
export type Source = typeof source;
export type Evidence = typeof evidence;
export type Board = {
  retired?: string[];
  items: Requirement[];
  packages: Pack[];
  sources: Source[];
  evidence: Evidence[];
};
export type Group = Exclude<keyof Board, 'evidence' | 'retired'>;
export type RecordItem = Board[Group][number];
export type Selection = { id: string; stamp: string };
export type Verdict = Selection & {
  reasons: string[];
  completion: string[];
  changed: boolean;
  link: null | {
    issue_id: string;
    status: string | null;
    review_cr: string | null;
    cr_status: string | null;
    analysis_job: string | null;
    job_status: string | null;
  };
};
export type View = {
  revision: number;
  board: Board;
  rows: Verdict[];
  site_checks: Record<string, string>;
  checks: Record<string, string>;
  stamps: Record<string, string>;
};
export type Input = { name: string; kind?: string; data?: string };
export type Preview = { board: Board; notices: string[]; counts: [string, number][] };
export type Proposal = Pick<Board, 'items' | 'packages'> & { questions: Record<string, string> };
export type Receipt = { id: string; issue_id: string | null; result: string; note: string };
