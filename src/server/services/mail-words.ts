/**
 * The words of the e-mails the platform sends about the account (a code, the deletion of the account, an invitation) and of the few lines it writes
 * into a person's feed, in the recipient's language. English is the fallback for any other language.
 */
export type MailLang = "en" | "ru" | "pl" | "uk";
export const mailLang = (locale: string | null | undefined): MailLang => (locale === "ru" || locale === "pl" || locale === "uk" ? locale : "en");

export interface MailText {
  subject: string;
  text: string;
  html: string;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

export type CodeAction = "export" | "admin" | "delete";

const CODE_WHAT: Record<MailLang, Record<CodeAction, string>> = {
  en: { export: "download a copy of your MLM CRM data", admin: "confirm sensitive actions in the MLM CRM platform admin for 10 minutes", delete: "delete your MLM CRM account" },
  ru: { export: "скачать копию ваших данных MLM CRM", admin: "подтвердить важные действия в администрировании платформы MLM CRM на 10 минут", delete: "удалить ваш аккаунт MLM CRM" },
  pl: { export: "pobrać kopię swoich danych MLM CRM", admin: "potwierdzić ważne działania w administracji platformy MLM CRM na 10 minut", delete: "usunąć swoje konto MLM CRM" },
  uk: { export: "завантажити копію ваших даних MLM CRM", admin: "підтвердити важливі дії в адмініструванні платформи MLM CRM на 10 хвилин", delete: "видалити ваш акаунт MLM CRM" },
};

/** The e-mail with the six-digit code. */
export function codeMail(locale: string | null | undefined, action: CodeAction, code: string): MailText {
  const l = mailLang(locale);
  const what = CODE_WHAT[l][action];
  const copy = {
    en: { subject: `Your MLM CRM confirmation code: ${code}`, use: `Use this code to ${what}`, rest: "It works for 10 minutes. If you did not ask for it, ignore this e-mail and consider signing out of all devices.", restHtml: "It works for 10 minutes. If you did not ask for it, ignore this e-mail." },
    ru: { subject: `Ваш код подтверждения MLM CRM: ${code}`, use: `Этим кодом можно ${what}`, rest: "Код действует 10 минут. Если вы его не запрашивали, просто проигнорируйте письмо и подумайте о выходе из аккаунта на всех устройствах.", restHtml: "Код действует 10 минут. Если вы его не запрашивали, просто проигнорируйте письмо." },
    pl: { subject: `Twój kod potwierdzenia MLM CRM: ${code}`, use: `Tym kodem możesz ${what}`, rest: "Kod działa 10 minut. Jeśli o niego nie prosiłeś, zignoruj tę wiadomość i rozważ wylogowanie ze wszystkich urządzeń.", restHtml: "Kod działa 10 minut. Jeśli o niego nie prosiłeś, zignoruj tę wiadomość." },
    uk: { subject: `Ваш код підтвердження MLM CRM: ${code}`, use: `Цим кодом можна ${what}`, rest: "Код діє 10 хвилин. Якщо ви його не запитували, просто проігноруйте лист і подумайте про вихід з акаунта на всіх пристроях.", restHtml: "Код діє 10 хвилин. Якщо ви його не запитували, просто проігноруйте лист." },
  }[l];
  return {
    subject: copy.subject,
    text: `${copy.use}: ${code}\n\n${copy.rest}`,
    html: `<p>${copy.use}:</p><p style="font-size:24px;letter-spacing:4px"><b>${code}</b></p><p>${copy.restHtml}</p>`,
  };
}

/** The e-mail that says the account is scheduled for deletion (or is being deleted now, when there is no grace period). */
export function deletionScheduledMail(locale: string | null | undefined, when: Date, immediate: boolean): MailText {
  const l = mailLang(locale);
  const d = when.toUTCString();
  const t = {
    en: { subject: "Your MLM CRM account will be deleted", now: "Your account is being deleted now.", later: `Your MLM CRM account is scheduled for deletion on ${d}. Until then you can cancel in Settings → Account. After that it cannot be undone.`, htmlA: "Your MLM CRM account is scheduled for deletion", htmlNow: " now", htmlOn: ` on <b>${d}</b>`, htmlB: "Until then you can cancel it in Settings → Account. After that it cannot be undone." },
    ru: { subject: "Ваш аккаунт MLM CRM будет удалён", now: "Ваш аккаунт удаляется прямо сейчас.", later: `Ваш аккаунт MLM CRM будет удалён ${d}. До этого момента удаление можно отменить в Настройки → Аккаунт. После этого вернуть его нельзя.`, htmlA: "Ваш аккаунт MLM CRM будет удалён", htmlNow: " прямо сейчас", htmlOn: ` <b>${d}</b>`, htmlB: "До этого момента удаление можно отменить в Настройки → Аккаунт. После этого вернуть его нельзя." },
    pl: { subject: "Twoje konto MLM CRM zostanie usunięte", now: "Twoje konto jest właśnie usuwane.", later: `Twoje konto MLM CRM zostanie usunięte ${d}. Do tego czasu możesz anulować w Ustawienia → Konto. Potem nie da się tego cofnąć.`, htmlA: "Twoje konto MLM CRM zostanie usunięte", htmlNow: " teraz", htmlOn: ` <b>${d}</b>`, htmlB: "Do tego czasu możesz anulować w Ustawienia → Konto. Potem nie da się tego cofnąć." },
    uk: { subject: "Ваш акаунт MLM CRM буде видалено", now: "Ваш акаунт видаляється просто зараз.", later: `Ваш акаунт MLM CRM буде видалено ${d}. До цього моменту видалення можна скасувати в Налаштування → Акаунт. Після цього повернути його не можна.`, htmlA: "Ваш акаунт MLM CRM буде видалено", htmlNow: " просто зараз", htmlOn: ` <b>${d}</b>`, htmlB: "До цього моменту видалення можна скасувати в Налаштування → Акаунт. Після цього повернути його не можна." },
  }[l];
  return { subject: t.subject, text: immediate ? t.now : t.later, html: `<p>${t.htmlA}${immediate ? t.htmlNow : t.htmlOn}.</p><p>${t.htmlB}</p>` };
}

/** The deletion was stopped: the person is the only owner of workspaces that others still use. */
export function deletionBlockedMail(locale: string | null | undefined, names: string[]): MailText {
  const l = mailLang(locale);
  const n = names.join(", ");
  const t = {
    en: { subject: "Your MLM CRM account was not deleted", a: `The deletion was stopped because you are the only owner of: ${n}.`, b: "Hand them over, then request deletion again." },
    ru: { subject: "Ваш аккаунт MLM CRM не удалён", a: `Удаление остановлено, потому что вы единственный владелец: ${n}.`, b: "Передайте их другому человеку и запросите удаление снова." },
    pl: { subject: "Twoje konto MLM CRM nie zostało usunięte", a: `Usuwanie zatrzymano, ponieważ jesteś jedynym właścicielem: ${n}.`, b: "Przekaż je innej osobie i poproś o usunięcie ponownie." },
    uk: { subject: "Ваш акаунт MLM CRM не видалено", a: `Видалення зупинено, бо ви єдиний власник: ${n}.`, b: "Передайте їх іншій людині та запитайте видалення знову." },
  }[l];
  return { subject: t.subject, text: `${t.a} ${t.b}`, html: `<p>${escapeHtml(t.a)}</p><p>${t.b}</p>` };
}

/** The receipt after the account is gone. */
export function deletedMail(locale: string | null | undefined): MailText {
  const l = mailLang(locale);
  const t = {
    en: { subject: "Your MLM CRM account was deleted", a: "Your MLM CRM account and personal data were deleted.", b: "Work you did with others stays, shown as “Deleted user”. Nothing else about you is kept except a record that the deletion happened." },
    ru: { subject: "Ваш аккаунт MLM CRM удалён", a: "Ваш аккаунт MLM CRM и личные данные удалены.", b: "Работа, которую вы делали вместе с другими, остаётся и показывается как «Удалённый пользователь». Больше о вас ничего не хранится, кроме записи о том, что удаление произошло." },
    pl: { subject: "Twoje konto MLM CRM zostało usunięte", a: "Twoje konto MLM CRM i dane osobowe zostały usunięte.", b: "Praca wykonana z innymi zostaje i jest pokazywana jako „Usunięty użytkownik”. Nic więcej o Tobie nie jest przechowywane poza zapisem, że usunięcie się odbyło." },
    uk: { subject: "Ваш акаунт MLM CRM видалено", a: "Ваш акаунт MLM CRM і особисті дані видалено.", b: "Робота, яку ви робили разом з іншими, залишається і показується як «Видалений користувач». Більше про вас нічого не зберігається, крім запису про те, що видалення відбулося." },
  }[l];
  return { subject: t.subject, text: `${t.a} ${t.b}`, html: `<p>${t.a}</p><p>${t.b}</p>` };
}

/** The invitation to a workspace, in the language of the person who invites (the person invited has no account yet). */
export function inviteMail(locale: string | null | undefined, workspaceName: string, link: string): MailText {
  const l = mailLang(locale);
  const w = escapeHtml(workspaceName);
  const t = {
    en: { subject: `You are invited to ${workspaceName} on MLM CRM`, text: `Join ${workspaceName} on MLM CRM: ${link}\n\nThe invitation expires in 7 days.`, a: `You are invited to <b>${w}</b> on MLM CRM.`, btn: "Accept invitation", b: "The invitation expires in 7 days." },
    ru: { subject: `Вас приглашают в «${workspaceName}» в MLM CRM`, text: `Присоединяйтесь к «${workspaceName}» в MLM CRM: ${link}\n\nПриглашение действует 7 дней.`, a: `Вас приглашают в <b>${w}</b> в MLM CRM.`, btn: "Принять приглашение", b: "Приглашение действует 7 дней." },
    pl: { subject: `Zaproszenie do „${workspaceName}” w MLM CRM`, text: `Dołącz do „${workspaceName}” w MLM CRM: ${link}\n\nZaproszenie wygasa po 7 dniach.`, a: `Zaproszono Cię do <b>${w}</b> w MLM CRM.`, btn: "Przyjmij zaproszenie", b: "Zaproszenie wygasa po 7 dniach." },
    uk: { subject: `Вас запрошують до «${workspaceName}» в MLM CRM`, text: `Приєднуйтесь до «${workspaceName}» в MLM CRM: ${link}\n\nЗапрошення діє 7 днів.`, a: `Вас запрошують до <b>${w}</b> в MLM CRM.`, btn: "Прийняти запрошення", b: "Запрошення діє 7 днів." },
  }[l];
  return { subject: t.subject, text: t.text, html: `<p>${t.a}</p><p><a href="${link}">${t.btn}</a></p><p>${t.b}</p>` };
}

/** The few lines written into a person's feed by the platform itself. */
const FEED = {
  en: { imported: "Imported note", project: (title: string) => `Project created: ${title}`, joined: "Created an account through your invitation link" },
  ru: { imported: "Импортированная заметка", project: (title: string) => `Создан проект: ${title}`, joined: "Создал(а) аккаунт по вашей пригласительной ссылке" },
  pl: { imported: "Zaimportowana notatka", project: (title: string) => `Utworzono projekt: ${title}`, joined: "Założył(a) konto z Twojego linku zapraszającego" },
  uk: { imported: "Імпортована нотатка", project: (title: string) => `Створено проєкт: ${title}`, joined: "Створив(ла) акаунт за вашим запрошувальним посиланням" },
} as const;
export const feedWords = (locale: string | null | undefined) => FEED[mailLang(locale)];
