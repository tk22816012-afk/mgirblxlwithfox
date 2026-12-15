export type CompetitionMode = "no_face" | "normal";
export type Role = "admin" | "judge";

export type Profile = {
  id: string;
  role: Role;
  display_name: string;
  avatar_url: string | null;
  enabled: boolean;
};

export type Contestant = {
  id: string;
  number: string;
  name: string;
  country: string;
  image_url: string | null;
  sort_order: number;
  active: boolean;
  locked: boolean;
  scores_revealed: boolean;
};

export type Scorecard = {
  contestant_id: string;
  judge_id: string;
  score: number;
  submitted_at: string;
};

export type CompetitionSettings = {
  id: boolean;
  mode: CompetitionMode;
  current_contestant_id: string | null;
  score_max: number;
  results_locked: boolean;
  scores_revealed: boolean;
  results_published: boolean;
  overlay_visible: boolean;
  overlay_graphic: string;
  updated_at: string;
};

export type OverlayState = {
  mode: CompetitionMode;
  overlay_visible: boolean;
  overlay_graphic: string;
  results_locked: boolean;
  scores_revealed: boolean;
  results_published: boolean;
  score_max: number;
  contestant: { id: string; number: string; name?: string; country?: string; image_url?: string | null } | null;
  scores: { judge: string; score: number }[];
  total: number;
  ranking: { rank: number; number: string; name: string; country: string; image_url: string | null; total: number }[];
};
