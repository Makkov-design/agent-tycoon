/**
 * Release notes for the player: what each version brings, in a few plain lines, in both
 * languages. The «Что нового» / «What's new» window shows the new version's entry once after an
 * update, and «История версий» / «Version history» lists them all (ui/ReleaseNotes.tsx).
 *
 * This is not CHANGELOG.md: that file is the technical record for the repository, this one is
 * what a player reads in the game. Every version gets its entry at the top: a short title, the
 * date, and one line per change a player notices, newest first (a test fails when the version
 * in package.json has none). A feature PR may start the next version's entry ahead of the
 * release, which then fixes its date; an entry newer than the build is not shown. No emoji or
 * arrows: the window draws the icons.
 *
 * Versions come in two kinds (decision 39). A major release is the first version of its line,
 * `0.3.0`, and its title names the whole line («Boss»); the versions after it, `0.3.1`, `0.3.2`…,
 * are its updates. The history groups each line's updates under its release.
 */

/** What kind of change a line is: something new, something that works better, a fix. */
export type NoteKind = 'new' | 'improved' | 'fixed';

/** A text in both of the game's languages. */
export interface Localized {
  ru: string;
  en: string;
}

export interface ReleaseNote {
  /** The version as in package.json, e.g. `0.3.6`. */
  version: string;
  /** The release day, `YYYY-MM-DD`. */
  date: string;
  /** A few words on what the version is about. */
  title: Localized;
  items: { kind: NoteKind; text: Localized }[];
}

/** Every released version, newest first. */
export const RELEASE_NOTES: ReleaseNote[] = [
  {
    version: '0.3.23',
    date: '2026-10-23',
    title: { ru: 'Живые экраны, ничего не теряется', en: 'Live screens, nothing is lost' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Мониторы в офисе повернулись к агентам экраном, и свет экрана падает на лицо агента цветом того, чем он занят на самом деле: код, чтение, терминал, тесты, поиск в интернете или проверка чужой работы. Пока агент ждёт вашего ответа, свет мигает жёлтым.',
          en: "The monitors in the office now face the agents, and the screen's light falls on an agent's face in the colour of what it is really doing: code, reading, a terminal, tests, searching the web or reviewing someone's work. While an agent waits for your answer, the light blinks amber.",
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'В карточке агента появился «Экран»: что он делает прямо сейчас простыми словами («Правит src/App.tsx») и что делал перед этим. В списке команды под именем тоже видно текущее действие.',
          en: 'The agent card has a «Screen»: what the agent is doing right now in plain words («Editing src/App.tsx») and what it did before. The team list shows the current action under each name too.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Закрыли программу, пока агент работал, или она упала: после запуска тот же агент продолжит тот же разговор с того же места, а не начнёт заново. Если программа закрылась во время работы, лента и лог задачи так и скажут; после второго такого раза задача ждёт кнопку «Повторить», и в «Очереди» написано, почему.',
          en: 'Closed the app while an agent worked, or it crashed: after the start the same agent goes on in the same conversation where it stopped, instead of starting over. If the app closed during the work, the feed and the task log say so; after a second time the task waits for «Retry», and the queue says why.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Неудачные попытки теперь считаются честно: перезапуск их не обнуляет и не тратит, а их число видно на карточке задачи.',
          en: 'Failed attempts are now counted honestly: a restart neither resets nor spends them, and their number shows on the task card.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Ревью не крутится бесконечно. После двух кругов, если QA всё ещё против, работа не принимается молча: спор приходит к вам. В «Очереди», на карточке задачи и под словами фаундера есть кнопки «Принять как есть» и «Ещё круг», и можно добавить своё слово разработчику.',
          en: 'Reviews no longer go round and round. After two rounds, if QA still objects, the work is not accepted in silence: the dispute comes to you. The queue, the task card and the founder’s line have «Accept as it is» and «Another round», with room for a word of your own to the developer.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'У каждого пункта в «Очереди» теперь написано, когда он уйдёт из списка: после вашего ответа, утверждения плана, кнопки «Повторить» или сброса лимита.',
          en: 'Every item in the queue now says what takes it off the list: your answer, the plan’s approval, «Retry» or the limit’s reset.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Видно, когда агент надолго замолчал: три минуты без единого действия — «Задумался над …», десять — «Уснул над …?». Это написано в списке команды и в карточке агента, а в офисе агент сначала задумывается за столом, потом засыпает. Программа ничего не останавливает: долгие тесты тоже идут молча, это просто подсказка посмотреть.',
          en: 'You can see when an agent has gone quiet for long: three minutes without a single action is «Deep in thought over …», ten is «Asleep over …?». It shows in the team list and on the agent card, and in the office the agent first thinks at the desk, then dozes off. Nothing is stopped: long test runs are silent too, it is a hint to look.',
        },
      },
    ],
  },
  {
    version: '0.3.22',
    date: '2026-10-14',
    title: { ru: 'Текст не вылезает за край', en: 'Text stays inside' },
    items: [
      {
        kind: 'fixed',
        text: {
          ru: 'Длинные варианты ответа на вопрос агента больше не вылезают за край «Очереди», карточки задачи, карточки агента и разговора с фаундером: кнопка переносит слова на несколько строк. Длинные названия задач и пути к файлам тоже переносятся, а длинное имя репозитория в верхней панели сокращается и не выталкивает кнопки за экран.',
          en: "Long answers an agent offers to its question no longer run past the edge of the queue, the task card, the agent card and the founder's conversation: the button wraps them onto several lines. Long task titles and file paths wrap too, and a long repository name in the top bar is shortened instead of pushing the buttons off screen.",
        },
      },
    ],
  },
  {
    version: '0.3.21',
    date: '2026-10-13',
    title: { ru: 'Фаундер в офисе', en: 'The founder in the office' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Вы в офисе: фаундер сидит за своим столом на каждом уровне, одетый так, как вы выбрали. Когда работа агента ждёт вашего решения, он подходит и встаёт у агента за спиной. Клик по фаундеру открывает «Переодеться».',
          en: "You in the office: the founder sits at a desk of its own on every level, dressed as you chose. When an agent's work waits for your decision, it walks over and stands behind them. A click on the founder opens «Dress up».",
        },
      },
    ],
  },
  {
    version: '0.3.20',
    date: '2026-10-13',
    title: { ru: 'Создайте себя', en: 'Create yourself' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Создайте себя: при первом запуске три коротких шага. Вы (имена и живой манекен с кубиком), Внешность (гардероб) и Характер фаундера. В офис можно войти с любого шага.',
          en: "Create yourself: three short steps on the first start. You (the names and a living mannequin with a die), Look (the wardrobe) and the founder's Character. The office opens from any step.",
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Окно «Переодеться»: кожа, причёска и цвет волос, верх, низ и обувь, очки, головной убор и мелочь, любой цвет, наряды «Гараж», «Корпорация» и «Киберпанк», кубик. Открывается из разговора с фаундером, из «Характера» и из палитры.',
          en: 'The «Dress up» window: skin, hair style and colour, top, bottom and shoes, glasses, headwear and an accessory, any colour, the «Garage», «Corporate» and «Cyberpunk» outfits, a die. Opens from the conversation with the founder, from «Character» and from the palette.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Портрет фаундера в шапке разговора, в верхней панели и в «Характере» нарисован теми же пикселями, что и люди в офисе. В старом сохранении фаундер одет случайно и сам предлагает переодеться.',
          en: "The founder's portrait in the conversation, the top bar and «Character» is drawn in the same pixels as the people in the office. In an old save the founder is dressed at random and offers to dress up.",
        },
      },
    ],
  },
  {
    version: '0.3.19',
    date: '2026-10-12',
    title: { ru: 'Темы офиса', en: 'Office themes' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Темы офиса: в настройках на вкладке «Вид» можно выбрать, как выглядит сам офис. Кроме классики появился «Неон»: ночной кибер-офис с тёмными панелями, светящимся полом, неоновыми трубками вдоль стен и огнями большого города за окнами.',
          en: 'Office themes: on the Look tab of the settings you can pick how the office itself looks. Besides the classic one there is now «Neon»: a night-city office with dark panels, a glowing floor, neon tubes along the walls and the lights of a big city outside.',
        },
      },
    ],
  },
  {
    version: '0.3.18',
    date: '2026-10-12',
    title: { ru: 'Детальные сотрудники', en: 'Detailed staff' },
    items: [
      {
        kind: 'improved',
        text: {
          ru: 'Сотрудники нарисованы заново, вдвое детальнее: лица с объёмом и тенью, глаза с бликом, причёски, одежда с воротниками, пуговицами и складками, разная обувь.',
          en: 'The staff are redrawn at twice the detail: faces with light and shadow, eyes that catch the light, hair, clothes with collars, buttons and pleats, and different shoes.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Сотрудники ходят плавнее: четыре шага вместо двух, руки качаются в такт.',
          en: 'The staff walk more smoothly: four steps instead of two, with the arms swinging in time.',
        },
      },
    ],
  },
  {
    version: '0.3.17',
    date: '2026-10-12',
    title: { ru: 'Фаундер говорит', en: 'The founder speaks' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Вместо помощника в офисе теперь фаундер: это вы. Имя ему дают на стартовом экране, разговор с ним открывает клавиша A или кнопка в верхней панели. На быстрые команды («статус», «что ждёт», «новая задача: …») он отвечает сразу и бесплатно, на остальное через Claude.',
          en: 'The assistant has become the founder: that is you in the office. It is named on the start screen, and the A key or the button in the top bar opens the conversation. Quick commands («status», «what needs me», «new task: …») it answers at once and for free, the rest through Claude.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Под словами фаундера о том, что ждёт вас, стоят кнопки решения: одобрить план, принять работу, ответить агенту одним из его вариантов, повторить задачу, открыть PR. Над полем ввода быстрые вопросы: «Что ждёт?», «Статус», «Новая задача…», «Помощь».',
          en: 'Under what the founder says about what waits for you are the buttons to decide: approve the plan, accept the work, answer the agent with one of its options, retry the task, open the PR. Over the box are quick questions: «What needs me?», «Status», «New task…», «Help».',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Окно «Характер» (значок масок в разговоре): имя, манера речи (деловая, дружеская, дерзкая, наставник или своими словами), «ты» или «вы», докладывать ли обо всём, напоминать ли о том, что ждёт дольше четверти часа, и какой Claude отвечает за фаундера: Haiku дешевле, Sonnet умнее.',
          en: 'A «Character» window (the masks icon in the conversation): the name, the manner of speech (business, friendly, bold, mentor, or your own words), informal or formal address, whether to report everything, whether to remind of what has waited over a quarter of an hour, and which Claude answers for the founder: Haiku is cheaper, Sonnet smarter.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Фаундер сам напоминает, один раз, о плане, работе или вопросе, который ждёт вас дольше 15 минут. С включённым «Докладывать обо всём» он сообщает о готовых задачах, упавших проверках и ошибках агентов.',
          en: 'The founder reminds you, once, of a plan, work or question that has waited for you over 15 minutes. With «Report everything» on it tells of finished tasks, failed checks and agent errors.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Старые сохранения открываются как раньше: имя помощника, разговор с ним и его расходы переходят к фаундеру.',
          en: 'Old saves open as before: the assistant’s name, the conversation with it and its spending pass to the founder.',
        },
      },
    ],
  },
  {
    version: '0.3.16',
    date: '2026-10-12',
    title: { ru: 'Свет настоящего дня', en: 'Real daylight' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Свет в офисе идёт за настоящим временем суток на вашем компьютере: утром солнце светит в окна слева, вечером справа, закат заливает всё золотом, а ночью горят настольные лампы и экраны.',
          en: 'The light in the office follows the real time of day on your computer: morning sun through the left windows, evening sun through the right, a golden sunset, and desk lamps and screens glowing at night.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'За окнами теперь виден мир: облака днём, звёзды ночью, деревья, улица или город, где вечером зажигаются окна.',
          en: 'You can see out of the windows now: clouds by day, stars at night, and trees, a street or a city whose windows light up in the evening.',
        },
      },
    ],
  },
  {
    version: '0.3.15',
    date: '2026-10-12',
    title: { ru: 'Надёжный помощник и детальный офис', en: 'A steadier assistant and a detailed office' },
    items: [
      {
        kind: 'fixed',
        text: {
          ru: 'Помощник иногда писал «Не смог ответить», хотя уже выполнил просьбу, например поставил задачу. Теперь он говорит, что уже что-то сделал, и предлагает проверить ленту, прежде чем просить снова.',
          en: 'The assistant sometimes said «I could not answer that» after it had already done what you asked, such as giving a task. Now it says it already did something and suggests checking the feed before asking again.',
        },
      },
      {
        kind: 'fixed',
        text: {
          ru: 'Помощник реже пишет «Не смог ответить»: при сбое он сам спрашивает Claude ещё раз, помнит, о чём только что сообщил (ответ «да» на его вопрос о плане понятен), а если ответить всё же не вышло, пишет, что именно случилось.',
          en: 'The assistant says «I could not answer that» less often: after a failure it asks Claude once more, remembers what it just told you (a «yes» to its question about a plan makes sense), and when it still cannot answer it says what went wrong.',
        },
      },
      {
        kind: 'fixed',
        text: {
          ru: 'Фраза вроде «задача в бэклоге, бери в работу» больше не создаёт новую задачу с таким названием: новая задача ставится словами «новая задача: …» или «задача: …».',
          en: 'A phrase like «task in the backlog, pick it up» no longer creates a new task by that name: a new task takes «new task: …» or «task: …».',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Офис нарисован заново, вдвое детальнее: доски пола, дерево столов, ткань кресел, металл стоек, мягкие тени под мебелью.',
          en: 'The office is redrawn at twice the detail: floorboards, wooden desks, fabric chairs, metal racks, soft shadows under the furniture.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'У стен появилась толщина: окна и дверь стоят в проёмах с подоконниками, на стенах картина, часы и розетки.',
          en: 'The walls have depth now: windows and the door sit in their openings with sills, and a picture, a clock and sockets hang on the walls.',
        },
      },
    ],
  },
  {
    version: '0.3.14',
    date: '2026-10-12',
    title: { ru: 'Защита компьютера', en: 'Protecting your computer' },
    items: [
      {
        kind: 'improved',
        text: {
          ru: 'Внутренний сервер игры теперь слушается только своего окна: другие программы на компьютере, в том числе команды агентов, не могут им управлять.',
          en: 'The game’s own server now obeys only its own window: other programs on the computer, the agents’ commands included, cannot drive it.',
        },
      },
      {
        kind: 'fixed',
        text: {
          ru: 'На подписке Claude дневной бюджет в долларах ничего не ограничивал: деньги там не списываются. Теперь в настройках на подписке есть только дневной лимит токенов и сказано почему, а верхняя панель и статистика показывают токены за сегодня из этого лимита.',
          en: 'On the Claude subscription the daily budget in dollars limited nothing, since no money is charged there. Now on the subscription the settings offer only the daily token limit and say why, and the top bar and the statistics show today’s tokens against it.',
        },
      },
      {
        kind: 'fixed',
        text: {
          ru: 'В «Итоге» задачи и на плане менеджера был виден служебный текст в фигурных скобках вместо пары понятных фраз. Теперь там короткое описание плана обычными словами.',
          en: 'A task’s «Summary» and the manager’s plan showed machine text in curly braces instead of a couple of plain sentences. Now they show a short description of the plan in plain words.',
        },
      },
    ],
  },
  {
    version: '0.3.13',
    date: '2026-10-11',
    title: { ru: 'Подключение без терминала', en: 'Connecting without a terminal' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Новый экран «Готовность» показывает, что нужно настоящим агентам: Git, вход в Claude, папку проекта и, по желанию, GitHub. Возле каждого пункта кнопка, которая это исправляет, и терминал больше не нужен.',
          en: 'A new «Readiness» screen shows what real agents need: Git, the Claude sign-in, the project folder and, if you like, GitHub. Each item has a button that fixes it, and you no longer need a terminal.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: '«Создать песочницу» одной кнопкой делает пустой проект для опытов. Свою папку можно выбрать в обычном окне выбора папки, и игра сама подготовит её для агентов, если вы согласитесь.',
          en: '«Create a sandbox» makes an empty project to experiment in with one press. You can also choose a folder of your own in the usual folder window, and the game prepares it for the agents once you agree.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Войти в Claude можно прямо из игры, вход идёт в браузере. Если вход пропал, на плашке над офисом есть кнопка «Войти в Claude».',
          en: 'You sign in to Claude from the game itself, in the browser. If the sign-in is lost, the banner over the office has a «Sign in to Claude» button.',
        },
      },
    ],
  },
  {
    version: '0.3.12',
    date: '2026-10-11',
    title: { ru: 'Крупные релизы и обновления', en: 'Major releases and updates' },
    items: [
      {
        kind: 'improved',
        text: {
          ru: 'В «Истории версий» видно, как движется игра: крупные релизы 0.1, 0.2 и 0.3 стоят в списке заголовками, под каждым идут его обновления, а на странице релиза собраны все его обновления.',
          en: '«Version history» shows how the game moves: the major releases 0.1, 0.2 and 0.3 head the list with their updates under each, and a release’s page lists all its updates.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Окно «Что нового» пишет, что пришло: крупный релиз или обновление.',
          en: 'The «What’s new» window says what has arrived: a major release or an update.',
        },
      },
    ],
  },
  {
    version: '0.3.11',
    date: '2026-10-11',
    title: { ru: 'Новая статистика, списки и окна', en: 'New statistics, drop-downs and windows' },
    items: [
      {
        kind: 'improved',
        text: {
          ru: 'Статистика разложена по вкладкам, графиков и чисел стало больше. Наведите мышь на столбец или полосу, и увидите числа под ней. С настоящими агентами видны расходы по дням, токены и изменённый код.',
          en: 'The statistics are split into tabs, with more charts and numbers. Point at a column or a bar to see its numbers. With real agents you also see spending by day, the tokens and the code changed.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Выпадающие списки нарисованы в стиле игры: язык, роль, усилие, вход и остальные. Текст в них хорошо читается в светлой и тёмной теме, а выбирать можно мышью или клавишами.',
          en: 'Drop-downs are drawn in the game’s own style: language, role, effort, sign-in and the rest. Their text reads well in the light and the dark theme, and you can pick with the mouse or the keys.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: '«История версий» больше не растёт: слева список версий, справа что вошло в выбранную, а окно одного размера, сколько бы версий ни было.',
          en: '«Version history» no longer grows: the versions are listed on the left, what the chosen one brought on the right, and the window keeps one size however many versions there are.',
        },
      },
      {
        kind: 'fixed',
        text: {
          ru: 'Окно «Пока вас не было» с длинным списком больше не уходит за край экрана: список прокручивается, а кнопки всегда на виду.',
          en: '«While you were away» with a long list no longer runs off the screen: the list scrolls and the buttons stay in view.',
        },
      },
    ],
  },
  {
    version: '0.3.10',
    date: '2026-10-11',
    title: { ru: 'Переключатели и графика в настройках', en: 'Switches, and graphics in the settings' },
    items: [
      {
        kind: 'improved',
        text: {
          ru: 'Всё, что включается и выключается, теперь переключатель, а не галочка: название слева, переключатель справа, а под названием написано, что он делает.',
          en: 'Everything you turn on or off is now a switch instead of a checkbox: the name on the left, the switch on the right, and what it does written under the name.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Качество графики переехало из меню звука в настройки, на вкладку «Вид». В меню динамика остались только звук и уведомления.',
          en: 'The graphics quality moved from the sound menu to the settings, on the «Look» tab. The speaker menu now holds only the sound and the notifications.',
        },
      },
    ],
  },
  {
    version: '0.3.9',
    date: '2026-10-11',
    title: { ru: 'Настройки по вкладкам', en: 'Settings in tabs' },
    items: [
      {
        kind: 'improved',
        text: {
          ru: 'Настройки разложены по вкладкам: «Агенты», «Бюджет», «Код и ревью», «Инструменты», «Вид» и «Игра». Под каждой галочкой написано, что она делает, а если закрыть окно с несохранёнными изменениями, игра переспросит.',
          en: 'The settings are split into tabs: «Agents», «Budget», «Code and review», «Tools», «Look» and «Game». Each switch says what it does, and closing with unsaved changes asks first.',
        },
      },
    ],
  },
  {
    version: '0.3.8',
    date: '2026-10-11',
    title: { ru: 'Найм, офис и команда по отдельности', en: 'Hiring, the office and the team apart' },
    items: [
      {
        kind: 'improved',
        text: {
          ru: 'Нанять агента теперь можно в отдельном окне в два шага: сначала роль, потом имя и как он будет работать. Модель, усилие и заметки спрятаны под строкой, раскройте её, если нужно.',
          en: 'Hiring now has a window of its own, in two steps: first the role, then the name and how the agent will work. Model, effort and notes are folded under one line; open it when you need them.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Кнопка с уровнем офиса вверху открывает маленькую панель только про офис: сколько столов занято и когда он вырастет. Уволить агента можно в его карточке, игра сначала переспросит.',
          en: 'The office level at the top opens a small panel about the office alone: the desks taken and when it grows. An agent is let go from their own card, after the game asks you first.',
        },
      },
    ],
  },
  {
    version: '0.3.7',
    date: '2026-10-11',
    title: { ru: 'Что нового и результат в браузере', en: 'What’s new, and the result in the browser' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'После обновления игра один раз показывает, что нового в версии. Вся история версий открывается кнопкой с номером версии внизу левой полоски, в настройках и в меню «Справка».',
          en: 'After an update the game shows once what the new version brings. The whole version history opens from the version number at the bottom of the left rail, in the settings and in the «Help» menu.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Кнопка «Открыть результат» на карточке ревью: если агенты сделали или поменяли веб-страницу, она откроется в браузере такой, какой они её сохранили.',
          en: 'An «Open the result» button on the review card: when the agents made or changed a web page, it opens in the browser as they saved it.',
        },
      },
    ],
  },
  {
    version: '0.3.6',
    date: '2026-10-11',
    title: { ru: 'Панели, курсор и значки', en: 'Panels, cursor and icons' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Панели «Команда» и «Задачи» растягиваются вширь, а «Лента» ввысь: потяните мышью за край. Двойной щелчок по краю возвращает размер.',
          en: 'Drag the edge of «Team» and «Tasks» to make them wider, and of the «Feed» to make it taller. A double click on the edge puts the size back.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Курсор мыши нарисован в пиксельном стиле офиса. Если привычнее системный, снимите галочку «Пиксельный курсор» в настройках.',
          en: 'The mouse cursor is drawn in the office’s pixel style. Prefer the system one? Untick «Pixel cursor» in the settings.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Все значки интерфейса теперь из одного набора, Tabler Icons: одинаковые в обоих стилях и в обеих темах.',
          en: 'Every icon of the interface now comes from one set, Tabler Icons: the same in both looks and both themes.',
        },
      },
    ],
  },
  {
    version: '0.3.5',
    date: '2026-10-11',
    title: { ru: 'Аккуратная «Очередь»', en: 'A tidy queue' },
    items: [
      {
        kind: 'fixed',
        text: {
          ru: 'Пункты «Очереди» читаются в одну колонку: сначала что ждёт и почему, кнопки под текстом. Название больше не сжимается рядом с кнопкой.',
          en: 'Items of the «Queue» read in one column: what waits and why first, the buttons under the text. The title no longer squeezes beside a button.',
        },
      },
      {
        kind: 'fixed',
        text: {
          ru: 'Длинный список прокручивается внутри окошка, а в светлой теме Koala заголовки больше не белые на белом.',
          en: 'A long list scrolls inside the drop-down, and in the Koala light theme the headings are no longer white on white.',
        },
      },
    ],
  },
  {
    version: '0.3.4',
    date: '2026-10-10',
    title: { ru: 'Новый вид Koala', en: 'The Koala look' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Новый стиль интерфейса «Koala»: тёмная рамка, спокойные серые тона, один оранжевый акцент, круглые кнопки. Теперь он стиль по умолчанию.',
          en: 'A new look for the interface, «Koala»: a dark frame, calm greys, one orange accent, rounded buttons. It is the default now.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Прежний вид остался как «Классический». Переключается на стартовом экране, в настройках и из палитры команд.',
          en: 'The previous look stays as «Classic». Switch on the start screen, in the settings or from the command palette.',
        },
      },
    ],
  },
  {
    version: '0.3.3',
    date: '2026-10-10',
    title: { ru: 'Игра обновляется сама', en: 'The game updates itself' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'При запуске игра сама находит новую версию, скачивает её по вашему «Обновить» и перезапускается. Офис и настройки сохраняются.',
          en: 'On start the game finds a newer version, downloads it when you say «Update» and restarts into it. The office and the settings are kept.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Меню «Справка»: «Проверить обновления…» и номер установленной версии.',
          en: 'The «Help» menu: «Check for updates…» and the installed version.',
        },
      },
    ],
  },
  {
    version: '0.3.2',
    date: '2026-10-10',
    title: { ru: 'Исправления после проверки', en: 'Fixes from testing' },
    items: [
      {
        kind: 'improved',
        text: {
          ru: 'Если вход в Claude истёк, баннер паузы показывает, что ответил Claude, и подсказывает, как войти снова.',
          en: 'When the Claude sign-in has expired, the pause banner shows what Claude said and how to sign in again.',
        },
      },
      {
        kind: 'fixed',
        text: {
          ru: 'Тестировщик, который проверил работу и ничего не нашёл, больше не застревает с ошибкой «изменений нет».',
          en: 'A tester who checked the work and found nothing no longer gets stuck on «no changes were made».',
        },
      },
    ],
  },
  {
    version: '0.3.1',
    date: '2026-10-10',
    title: { ru: 'Карточка ревью', en: 'The review card' },
    items: [
      {
        kind: 'fixed',
        text: {
          ru: 'Карточка ревью больше не сжимает тексты и кнопки в одну строку: всё в одну колонку при любой ширине панели.',
          en: 'The review card no longer squeezes its texts and buttons into one row: it is one column at any panel width.',
        },
      },
      {
        kind: 'fixed',
        text: {
          ru: 'Пройденная проверка в карточке ревью отмечена зелёным.',
          en: 'A passed check on the review card is green.',
        },
      },
    ],
  },
  {
    version: '0.3.0',
    date: '2026-10-10',
    title: { ru: 'Начальник', en: 'Boss' },
    items: [
      {
        kind: 'new',
        text: {
          ru: '«Очередь»: всё, что ждёт вашего решения, в одном списке. Клавиша Q открывает её, W ведёт к следующему пункту.',
          en: 'The «Queue»: everything that waits for your decision in one list. Q opens it, W goes to the next item.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'План перед работой: план менеджера ждёт вашего одобрения, с оценкой стоимости. Шаги можно поправить или вернуть план с причиной.',
          en: 'A plan before the work: the manager’s plan waits for your approval, with a cost estimate. Edit the steps or send it back with a reason.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Проверка и ревью: каждая попытка проверяется командой репозитория, готовая работа ждёт вашего ревью, а замечания можно оставить к строкам кода.',
          en: 'Checks and review: every attempt runs the repository’s check, finished work waits for your review, and you can comment on lines of code.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Агент спрашивает, когда не может решить сам, а вы отвечаете кнопкой или своими словами.',
          en: 'An agent asks when it cannot decide by itself; you answer with a button or in your own words.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: '«Пока вас не было»: сводка, когда вы возвращаетесь, и вкладка «Отчёт» у каждой задачи.',
          en: '«While you were away»: a summary when you come back, and a «Report» tab on every task.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Помощник: говорите с офисом обычными словами (Ctrl+K или клавиша A).',
          en: 'The assistant: talk to the office in plain words (Ctrl+K or the A key).',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Вход по API-ключу, вставленному прямо в настройках.',
          en: 'Sign in with an API key pasted right in the settings.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'На настоящем репозитории вместо уровней и настроения честные показатели: послужной список агента и что держит его работу.',
          en: 'On a real repository, honest indicators instead of levels and mood: each agent’s track record and what holds its work up.',
        },
      },
    ],
  },
  {
    version: '0.2.1',
    date: '2026-10-08',
    title: { ru: 'Установщик для Windows', en: 'A Windows installer' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Первый установщик для Windows: ярлыки на рабочем столе и в меню «Пуск», без Node и терминала.',
          en: 'The first Windows installer: shortcuts on the desktop and in the Start menu, no Node or terminal needed.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Настройки понятнее объясняют, почему новая игра недоступна и что будет при загрузке сохранения.',
          en: 'The settings explain better why a new game is not available and what loading a save does.',
        },
      },
    ],
  },
  {
    version: '0.2.0',
    date: '2026-10-08',
    title: { ru: 'Новый интерфейс и честные механики', en: 'A new interface and honest mechanics' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Новый интерфейс: офис в центре, панели «Команда», «Задачи» и «Лента» по краям, палитра команд Ctrl+K.',
          en: 'A new interface: the office in the middle, the «Team», «Tasks» and «Feed» panels round it, the Ctrl+K command palette.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Три офиса, гараж, офис и студия, растут вместе с командой. Новички заходят в дверь, уволенные уходят через неё.',
          en: 'Three offices, a garage, an office and a studio, grow with the team. New hires walk in through the door, leavers walk out.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Офис и сотрудники нарисованы пиксельной графикой, а сцена работает быстрее.',
          en: 'The office and its people are pixel art now, and the scene runs faster.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Дневной бюджет и расходы по задачам, агентам и дням.',
          en: 'A daily budget, and spending per task, per agent and per day.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Сохранения: офис можно скачать файлом и загрузить обратно.',
          en: 'Saves: download the office as a file and load it back.',
        },
      },
      {
        kind: 'improved',
        text: {
          ru: 'Только честные механики: нет денег, зарплат и случайных событий. Найм теперь профиль агента, а обучение заметки для него.',
          en: 'Honest mechanics only: no money, salaries or random events. Hiring is an agent’s profile, training is notes for it.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Русский и английский во всей игре и пошаговая инструкция по тестированию.',
          en: 'Russian and English throughout, and a step-by-step testing guide.',
        },
      },
    ],
  },
  {
    version: '0.1.0',
    date: '2026-10-07',
    title: { ru: 'Первая версия', en: 'The first version' },
    items: [
      {
        kind: 'new',
        text: {
          ru: 'Изометрический офис, где сотрудники ходят, работают и думают вслух.',
          en: 'An isometric office where the staff walk about, work and think aloud.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Настоящие агенты Claude: задача, ветка в git и pull request.',
          en: 'Real Claude agents: a task, a git branch and a pull request.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Вход по подписке Claude: при исчерпании лимита агенты встают на паузу и продолжают сами.',
          en: 'Sign in with your Claude subscription: on a limit the agents pause and carry on by themselves.',
        },
      },
      {
        kind: 'new',
        text: {
          ru: 'Звук, день и ночь, тур по интерфейсу и настольное приложение.',
          en: 'Sound, day and night, an interface tour and a desktop app.',
        },
      },
    ],
  },
];

/** The line a version belongs to: `0.3` for the release 0.3.0 and its updates 0.3.1, 0.3.2… */
export function releaseLine(version: string): string {
  const [major = '0', minor = '0'] = version.split('.');
  return `${major}.${minor}`;
}

/** Whether a version is a major release (the first of its line, `0.3.0`) rather than an update. */
export function isMajorRelease(version: string): boolean {
  return /^\d+\.\d+\.0$/.test(version);
}

/** One line of versions: its major release (when it is among the notes) and its updates. */
export interface ReleaseGroup {
  /** `0.3`. */
  line: string;
  release?: ReleaseNote;
  /** Newest first, as the notes are. */
  updates: ReleaseNote[];
}

/** Notes (newest first) gathered by line, the newest line first. */
export function groupByRelease(notes: readonly ReleaseNote[]): ReleaseGroup[] {
  const groups = new Map<string, ReleaseGroup>();
  for (const note of notes) {
    const line = releaseLine(note.version);
    const group = groups.get(line) ?? { line, updates: [] };
    groups.set(line, group);
    if (isMajorRelease(note.version)) group.release = note;
    else group.updates.push(note);
  }
  return [...groups.values()];
}
