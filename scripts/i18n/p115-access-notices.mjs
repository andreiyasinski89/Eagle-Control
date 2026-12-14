// The notices (bell and e-mail) of the paid model, the price line on the sign-up page and the link to the refunds page.
const fragment = {
  en: {
    notices: {
      accessTrial3: { title: "3 days left of your free trial", body: "The trial ends on {date}. To keep your access, subscribe for 10 USD a month. Your data is safe either way." },
      accessTrial1: { title: "1 day left of your free trial", body: "The trial ends on {date}. Subscribe to keep your access. Your data is safe either way." },
      accessTrial0: { title: "Your free trial ends today", body: "Access ends on {date}. Subscribe to keep it. Your data is not deleted and comes back the moment you pay." },
      accessPaid: { title: "Payment received", body: "Thank you. Your access is paid until {date}." },
      accessFailed: { title: "Your payment did not go through", body: "Access goes on until {date}. Fix the payment in PayPal before then, or subscribe again, to keep it." },
      accessBlocked: { title: "Your access is paused", body: "Your trial or subscription has ended. Your data is safe and nothing was deleted. Open the subscription page to continue." },
      accessCancelled: { title: "Subscription cancelled", body: "There will be no more charges. Your access stays until {date}." },
      accessLaunch: { title: "MLM CRM is becoming a paid service", body: "You have full access for 7 more days, until {date}. After that the subscription is 10 USD a month. Your data is safe." },
    },
    auth: { priceNote: "7 days free, then 10 USD a month. No card needed to start." },
    legal: { refunds: "Cancellation and refunds" },
  },
  ru: {
    notices: {
      accessTrial3: { title: "До конца пробного периода 3 дня", body: "Пробный период заканчивается {date}. Чтобы сохранить доступ, оформите подписку за 10 $ в месяц. Ваши данные в сохранности в любом случае." },
      accessTrial1: { title: "До конца пробного периода 1 день", body: "Пробный период заканчивается {date}. Оформите подписку, чтобы сохранить доступ. Ваши данные в сохранности в любом случае." },
      accessTrial0: { title: "Пробный период заканчивается сегодня", body: "Доступ закончится {date}. Оформите подписку, чтобы сохранить его. Данные не удаляются и вернутся сразу после оплаты." },
      accessPaid: { title: "Платёж получен", body: "Спасибо. Доступ оплачен до {date}." },
      accessFailed: { title: "Платёж не прошёл", body: "Доступ сохраняется до {date}. Исправьте оплату в PayPal до этого срока или оформите подписку заново, чтобы не потерять доступ." },
      accessBlocked: { title: "Доступ приостановлен", body: "Пробный период или подписка закончились. Ваши данные в сохранности, ничего не удалено. Откройте страницу подписки, чтобы продолжить." },
      accessCancelled: { title: "Подписка отменена", body: "Больше списаний не будет. Доступ сохранится до {date}." },
      accessLaunch: { title: "MLM CRM становится платным сервисом", body: "У вас ещё 7 дней полного доступа, до {date}. Дальше подписка стоит 10 $ в месяц. Ваши данные в сохранности." },
    },
    auth: { priceNote: "7 дней бесплатно, затем 10 $ в месяц. Для начала карта не нужна." },
    legal: { refunds: "Отмена и возвраты" },
  },
  pl: {
    notices: {
      accessTrial3: { title: "Zostały 3 dni okresu próbnego", body: "Okres próbny kończy się {date}. Aby zachować dostęp, wykup subskrypcję za 10 USD miesięcznie. Twoje dane są bezpieczne w każdym przypadku." },
      accessTrial1: { title: "Został 1 dzień okresu próbnego", body: "Okres próbny kończy się {date}. Wykup subskrypcję, aby zachować dostęp. Twoje dane są bezpieczne w każdym przypadku." },
      accessTrial0: { title: "Twój okres próbny kończy się dzisiaj", body: "Dostęp kończy się {date}. Wykup subskrypcję, aby go zachować. Dane nie są usuwane i wracają zaraz po opłaceniu." },
      accessPaid: { title: "Płatność otrzymana", body: "Dziękujemy. Dostęp jest opłacony do {date}." },
      accessFailed: { title: "Płatność nie przeszła", body: "Dostęp trwa do {date}. Popraw płatność w PayPal do tego czasu lub wykup subskrypcję ponownie, aby go zachować." },
      accessBlocked: { title: "Dostęp jest wstrzymany", body: "Okres próbny lub subskrypcja się skończyły. Twoje dane są bezpieczne, nic nie usunięto. Otwórz stronę subskrypcji, aby kontynuować." },
      accessCancelled: { title: "Subskrypcja anulowana", body: "Nie będzie więcej pobrań. Dostęp zostaje do {date}." },
      accessLaunch: { title: "MLM CRM staje się usługą płatną", body: "Masz jeszcze 7 dni pełnego dostępu, do {date}. Potem subskrypcja kosztuje 10 USD miesięcznie. Twoje dane są bezpieczne." },
    },
    auth: { priceNote: "7 dni za darmo, potem 10 USD miesięcznie. Na start nie trzeba karty." },
    legal: { refunds: "Anulowanie i zwroty" },
  },
  uk: {
    notices: {
      accessTrial3: { title: "До кінця пробного періоду 3 дні", body: "Пробний період закінчується {date}. Щоб зберегти доступ, оформіть підписку за 10 $ на місяць. Ваші дані в безпеці в будь-якому разі." },
      accessTrial1: { title: "До кінця пробного періоду 1 день", body: "Пробний період закінчується {date}. Оформіть підписку, щоб зберегти доступ. Ваші дані в безпеці в будь-якому разі." },
      accessTrial0: { title: "Пробний період закінчується сьогодні", body: "Доступ закінчиться {date}. Оформіть підписку, щоб зберегти його. Дані не видаляються й повернуться одразу після оплати." },
      accessPaid: { title: "Платіж отримано", body: "Дякуємо. Доступ оплачено до {date}." },
      accessFailed: { title: "Платіж не пройшов", body: "Доступ зберігається до {date}. Виправте оплату в PayPal до цього терміну або оформіть підписку заново, щоб не втратити доступ." },
      accessBlocked: { title: "Доступ призупинено", body: "Пробний період або підписка закінчилися. Ваші дані в безпеці, нічого не видалено. Відкрийте сторінку підписки, щоб продовжити." },
      accessCancelled: { title: "Підписку скасовано", body: "Більше списань не буде. Доступ збережеться до {date}." },
      accessLaunch: { title: "MLM CRM стає платним сервісом", body: "У вас ще 7 днів повного доступу, до {date}. Далі підписка коштує 10 $ на місяць. Ваші дані в безпеці." },
    },
    auth: { priceNote: "7 днів безкоштовно, потім 10 $ на місяць. Для початку картка не потрібна." },
    legal: { refunds: "Скасування і повернення" },
  },
};
export default fragment;
