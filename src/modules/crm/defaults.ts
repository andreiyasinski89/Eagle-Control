export interface StageDefault {
  name: string;
  probability: number;
  isWon?: boolean;
  isLost?: boolean;
}

export const DEFAULT_PIPELINE_NAME = "Sales";

export const DEFAULT_STAGES: StageDefault[] = [
  { name: "New lead", probability: 10 },
  { name: "Qualification", probability: 20 },
  { name: "Meeting / presentation", probability: 40 },
  { name: "Proposal", probability: 60 },
  { name: "Negotiation", probability: 80 },
  { name: "Won", probability: 100, isWon: true },
  { name: "Lost", probability: 0, isLost: true },
];

export type DefaultLang = "en" | "ru" | "pl" | "uk";
export const defaultLang = (locale: string | null | undefined): DefaultLang => (locale === "ru" || locale === "pl" || locale === "uk" ? locale : "en");

/** The funnel of a new workspace in the owner's language: the pipeline and its seven stages, in the order of DEFAULT_STAGES. */
const FUNNEL: Record<DefaultLang, { pipeline: string; stages: string[] }> = {
  en: { pipeline: DEFAULT_PIPELINE_NAME, stages: DEFAULT_STAGES.map((s) => s.name) },
  ru: { pipeline: "Продажи", stages: ["Новая заявка", "Квалификация", "Встреча / презентация", "Предложение", "Переговоры", "Выиграно", "Потеряно"] },
  pl: { pipeline: "Sprzedaż", stages: ["Nowy lead", "Kwalifikacja", "Spotkanie / prezentacja", "Oferta", "Negocjacje", "Wygrana", "Przegrana"] },
  uk: { pipeline: "Продажі", stages: ["Нова заявка", "Кваліфікація", "Зустріч / презентація", "Пропозиція", "Переговори", "Виграно", "Втрачено"] },
};
export const defaultFunnel = (locale: string | null | undefined) => FUNNEL[defaultLang(locale)];

/**
 * Why a person said no, as a network marketer meets it (the same reasons as the people funnel asks), in the order they are offered.
 * The first of each language is also the sign that a workspace already has them.
 */
const MLM_REASONS: Record<DefaultLang, { notInterested: string; noTime: string; distrustMlm: string; distrustProduct: string; familyAgainst: string; other: string }> = {
  en: { notInterested: "Not interested", noTime: "No time", distrustMlm: "Does not trust network marketing", distrustProduct: "Does not trust the product", familyAgainst: "Family is against", other: "Other" },
  ru: { notInterested: "Не интересно", noTime: "Нет времени", distrustMlm: "Не доверяет сетевому бизнесу", distrustProduct: "Не доверяет продукту", familyAgainst: "Семья против", other: "Другое" },
  pl: { notInterested: "Nie jest zainteresowany", noTime: "Brak czasu", distrustMlm: "Nie ufa marketingowi sieciowemu", distrustProduct: "Nie ufa produktowi", familyAgainst: "Rodzina jest przeciw", other: "Inne" },
  uk: { notInterested: "Не цікаво", noTime: "Немає часу", distrustMlm: "Не довіряє мережевому бізнесу", distrustProduct: "Не довіряє продукту", familyAgainst: "Родина проти", other: "Інше" },
};

/** The five reasons every workspace was given at first, in English, and what each is called in another language. Workspaces made before 0.81 still hold them. */
export const OLD_LOST_REASONS = ["Price too high", "Chose a competitor", "No budget", "No response", "Not a fit"] as const;
const OLD_REASONS_IN: Record<Exclude<DefaultLang, "en">, Record<(typeof OLD_LOST_REASONS)[number], string>> = {
  ru: { "Price too high": "Слишком дорого", "Chose a competitor": "Выбрал другую компанию", "No budget": "Нет денег", "No response": "Не отвечает", "Not a fit": "Не подходит" },
  pl: { "Price too high": "Za drogo", "Chose a competitor": "Wybrał inną firmę", "No budget": "Brak pieniędzy", "No response": "Nie odpowiada", "Not a fit": "Nie pasuje" },
  uk: { "Price too high": "Занадто дорого", "Chose a competitor": "Обрав іншу компанію", "No budget": "Немає грошей", "No response": "Не відповідає", "Not a fit": "Не підходить" },
};

/** The reasons offered when a deal is marked lost in a new workspace. */
export function defaultLostReasons(locale: string | null | undefined): string[] {
  const lang = defaultLang(locale);
  const m = MLM_REASONS[lang];
  const old = lang === "en" ? (n: (typeof OLD_LOST_REASONS)[number]) => n : (n: (typeof OLD_LOST_REASONS)[number]) => OLD_REASONS_IN[lang][n];
  return [m.notInterested, old("No budget"), m.noTime, m.distrustMlm, m.distrustProduct, m.familyAgainst, old("Chose a competitor"), old("No response"), m.other];
}
/** What an older workspace is given on top of what it has: the reasons of people in the network, and the old five in its language. */
export function lostReasonUpgrade(locale: string | null | undefined): { rename: [string, string][]; add: string[]; marker: string } {
  const lang = defaultLang(locale);
  const m = MLM_REASONS[lang];
  return {
    rename: lang === "en" ? [] : OLD_LOST_REASONS.map((n) => [n, OLD_REASONS_IN[lang][n]] as [string, string]),
    add: [m.notInterested, m.noTime, m.distrustMlm, m.distrustProduct, m.familyAgainst, m.other],
    marker: m.notInterested,
  };
}

/** Kept for what still reads the English list. */
export const DEFAULT_LOST_REASONS = defaultLostReasons("en");
