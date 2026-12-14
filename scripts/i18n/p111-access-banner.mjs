// The banner above the workspace for an account on the 7-day trial or in the grace days after a failed payment.
const fragment = {
  en: { subscription: { bannerTrial: "Free trial: {n, plural, one {# day} other {# days}} left.", bannerGrace: "The payment did not go through. Access goes on until {date}.", bannerOpen: "Subscription" } },
  ru: { subscription: { bannerTrial: "Пробный период: осталось {n, plural, one {# день} few {# дня} many {# дней} other {# дня}}.", bannerGrace: "Платёж не прошёл. Доступ сохраняется до {date}.", bannerOpen: "Подписка" } },
  pl: { subscription: { bannerTrial: "Okres próbny: zostało {n, plural, one {# dzień} few {# dni} many {# dni} other {# dnia}}.", bannerGrace: "Płatność nie przeszła. Dostęp trwa do {date}.", bannerOpen: "Subskrypcja" } },
  uk: { subscription: { bannerTrial: "Пробний період: залишилося {n, plural, one {# день} few {# дні} many {# днів} other {# дня}}.", bannerGrace: "Платіж не пройшов. Доступ зберігається до {date}.", bannerOpen: "Підписка" } },
};
export default fragment;
