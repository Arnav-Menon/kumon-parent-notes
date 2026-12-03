// Fixed vocabulary the AI may tag notes with. Built from the themes in the existing call notes.
export const TAGS = {
  work_amount: "Amount of work",
  difficulty: "Difficulty of work",
  skills: "Specific skills",
  habits: "Study habits",
  independence: "Independence",
  confidence: "Confidence / motivation",
  tablet: "Tablet",
  paper: "Paper worksheets",
  test_results: "Tests / results",
  communication: "Wants more updates",
  schedule: "Schedule / attendance",
  billing: "Billing",
  home_support: "Help at home",
  praise: "Praise",
} as const;

export type Tag = keyof typeof TAGS;
export const TAG_IDS = Object.keys(TAGS) as Tag[];
export const isTag = (v: unknown): v is Tag => typeof v === "string" && v in TAGS;
