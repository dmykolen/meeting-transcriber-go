// Sample data for working on the interface without the models.
//
// Only reachable when the Wails bridge is absent AND the build is a development
// one: `import.meta.env.DEV` is a compile-time constant, so Vite removes this
// file entirely from a production bundle. Nothing here ever ships.
import type {
  Answer,
  Meeting,
  Recording,
  Settings,
  Sticky,
  Action,
  Summary,
  VoiceNote,
} from "./api"

const summary = {
  title: "Скрипти, безпека і Northwind",
  overview:
    "Коротко пройшлися по поточних задачах команди: Софія працює над скриптами для витягування даних, Тарас — над архітектурними й безпековими питаннями, а Марта — над пакетом документів для Northwind.",
  chapters: [
    {
      start: 0,
      title: "Скрипти для витягування даних",
      summary:
        "Софія розповіла, що скрипти вже тягнуть замовлення з CRM, але падають на записах без дати закриття — таких близько 4% із 12 тисяч. Тарас запропонував не відкидати їх, а позначати окремим статусом, щоб звіт не занижував обсяги. Зійшлися, що Софія спершу перевірить, звідки беруться порожні дати, і лише тоді змінюватиме скрипт.",
    },
    {
      start: 441,
      title: "Безпека та доступ",
      summary:
        "Тарас пояснив, що повністю закривати продукт не можна: ним користуються двоє підрядників. Тому доступ ззовні обмежать, а працювати можна буде лише через VPN. Марта спитала, які саме IP-діапазони вписати в правила, — відповіді поки немає. Безпекові питання планують закрити до 3-го числа.",
    },
    {
      start: 733,
      title: "Матеріали для Northwind",
      summary:
        "Марта готує пакет відповідей на запитання Northwind; бракує розділу про зберігання даних. Домовилися, що вона додасть його сьогодні.",
    },
  ],
  topics: ["скрипти", "безпека", "Northwind"],
  decisions: [
    "Продукт не закривають повністю, а обмежують для зовнішнього світу; доступ лишиться через VPN.",
    "Питання з безпекою планують закрити до 3-го числа.",
  ],
  action_items: [
    {
      task: "Продовжити розбиратися зі скриптами для витягування даних",
      owner: "Sofia",
      due: "",
      done: false,
    },
    {
      task: "Додати матеріали відповіді на запитання Northwind",
      owner: "Marta",
      due: "сьогодні",
      done: false,
    },
  ],
  open_questions: ["Які саме IP-діапазони треба вказати для обмежень доступу?"],
}

const talk = (r: Recording) =>
  Array.from({ length: Math.floor(r.duration / 22) }, (_, i) => ({
    start: i * 22,
    end: i * 22 + 8 + ((i * 7) % 13),
    speaker: r.speakers![(i * 5 + (i >> 2)) % r.speakers!.length],
    text: ["Тоді дивімось на чергу: де вона росте.", "Після обіду вона подвоюється.", "Добре, а якщо обмежити паралельні запити?", "Спробуймо на тестовому середовищі й порівняймо."][i % 4],
  }))
const older = Array.from({ length: 140 }, (_, i) => ({
  recording: 1,
  kind: "meeting" as const,
  index: 100 + i,
  title: ["Планування спринту", "Огляд доступів", "Демо платформи"][i % 3],
  started: new Date(Date.now() - (3 + i * 0.95) * 8.64e7).toISOString(),
  mine: i % 6 === 0,
  task: ["Підготувати порівняння лімітів", "Надіслати схему доступів", "Перевірити нічний бекап", "Узгодити дату демо"][i % 4],
  owner: i % 6 === 0 ? "Marta" : ["Sofia", "Ostap", ""][i % 3],
  due: "",
  done: false,
}))

/** How many meetings the project document has read; a rebuild walks it up. */
let folded = 12
let missing = 3
let pairs = [
  { first: 31, second: 32, gap: 0 },
  { first: 33, second: 34, gap: 14 },
]
let unwritten = 26
let writing = false
const halves = new Map<number, Recording[]>()
let sorting = { left: 4, done: 0, total: 0, problem: "" }

const sampleGroups = [
  { id: 1, name: "Northwind", count: 8, colour: "", pinned: true },
  { id: 2, name: "AI platform", count: 5, colour: "", pinned: true },
  { id: 3, name: "Mobile app", count: 4, colour: "", pinned: false },
  { id: 4, name: "Billing v2", count: 3, colour: "", pinned: false },
  { id: 5, name: "Security audit", count: 3, colour: "", pinned: false },
  { id: 6, name: "Data warehouse", count: 2, colour: "", pinned: false },
  { id: 7, name: "Hiring Q4", count: 2, colour: "", pinned: false },
  { id: 8, name: "Customer portal", count: 1, colour: "", pinned: false },
]

const sampleWork = [
  {
    item: 1,
    state: "open",
    by: "",
    pinned: false,
    stream: "Ролі",
    text: "Узгодити перелік ролей із безпекою",
    owner: "Taras",
    due: "",
    done: false,
    times: 3,
    from: 1,
    index: -1,
    when: new Date(Date.now() - 3e6).toISOString(),
  },
  {
    item: 2,
    state: "done",
    by: "",
    pinned: true,
    stream: "Доступ",
    text: "Закрити доступ ззовні",
    owner: "Sofia",
    due: "",
    done: true,
    times: 1,
    from: 2,
    index: -1,
    when: new Date(Date.now() - 9e7).toISOString(),
  },
  {
    item: 6,
    state: "open",
    by: "",
    pinned: false,
    stream: "Скрипти",
    text: "Перевірити порожні дати у старому CSV-експорті",
    owner: "Sofia",
    due: "",
    done: false,
    times: 1,
    from: 1,
    index: -1,
    when: new Date(Date.now() - 48 * 8.64e7).toISOString(),
  },
  {
    item: 7,
    state: "open",
    by: "",
    pinned: false,
    stream: "Доступ",
    text: "Нагадати про тестовий обліковий запис для підрядника",
    owner: "Marta",
    due: "",
    done: false,
    times: 1,
    from: 1,
    index: -1,
    when: new Date(Date.now() - 62 * 8.64e7).toISOString(),
  },
]

const recordings: Recording[] = [
  {
    id: 1,
    kind: "meeting",
    audio: "sample-1.wav",
    group: 1,
    filed: "auto",
    guess: 1,
    score: 0.93,
    title: summary.title,
    started: new Date(Date.now() - 3e6).toISOString(),
    duration: 1826,
    language: "uk",
    status: "done",
    progress: 1,
    turns: 153,
    speakers: ["Marta", "Sofia", "Taras Petrenko"],
    summary,
  },
  {
    id: 2,
    kind: "meeting",
    audio: "sample-2.wav",
    group: 0,
    title: "Планування спринту 14",
    started: new Date(Date.now() - 9e7).toISOString(),
    duration: 2387,
    language: "uk",
    status: "summarising",
    progress: 0.9,
    turns: 210,
    speakers: ["Marta", "Ostap"],
  },
  {
    id: 3,
    kind: "note",
    audio: "sample-3.wav",
    group: 0,
    title: "note 2026-09-01 08:12.wav",
    started: new Date(Date.now() - 1.8e8).toISOString(),
    duration: 214,
    language: "uk",
    status: "transcribing",
    progress: 0.35,
    turns: 0,
  },
  {
    id: 4,
    kind: "meeting",
    audio: "sample-4.wav",
    group: 0,
    title: "meeting 2026-08-30 22:39.wav",
    started: new Date(Date.now() - 2.6e8).toISOString(),
    duration: 0,
    language: "",
    status: "failed",
    progress: 0,
    turns: 0,
    problem: "could not read the audio: no data chunk",
  },
  {
    id: 5,
    kind: "meeting",
    audio: "sample-5.wav",
    group: 0,
    title: "meeting 2026-09-28 17:31.wav",
    started: new Date(Date.now() - 4e6).toISOString(),
    duration: 3677,
    language: "",
    status: "queued",
    progress: 0,
    turns: 0,
  },
  {
    id: 6,
    kind: "meeting",
    audio: "sample-6.wav",
    group: 0,
    title: "meeting 2026-09-28 18:52.wav",
    started: new Date(Date.now() - 2.5e6).toISOString(),
    duration: 1544,
    language: "",
    status: "queued",
    progress: 0,
    turns: 0,
  },
  {
    id: 20,
    kind: "meeting",
    audio: "sample-20.wav",
    group: 0,
    filed: "guess",
    guess: 2,
    score: 0.71,
    title: "Ліміти моделей і черга запитів",
    started: new Date(Date.now() - 1.3e8).toISOString(),
    duration: 1490,
    language: "uk",
    status: "done",
    progress: 1,
    turns: 96,
    speakers: ["Ostap", "Sofia"],
    summary: { ...summary, title: "Ліміти моделей і черга запитів" },
  },
  {
    id: 21,
    kind: "meeting",
    audio: "sample-21.wav",
    group: 2,
    filed: "hand",
    title: "Розгортання платформи в новому регіоні",
    started: new Date(Date.now() - 1.5e8).toISOString(),
    duration: 2210,
    language: "uk",
    status: "done",
    progress: 1,
    turns: 140,
    speakers: ["Marta", "Taras Petrenko"],
    summary: { ...summary, title: "Розгортання платформи в новому регіоні" },
  },
  ...(
    [
      [32, "Оцінювання черги запитів", 2, 73, 1260],
      [31, "Беклог платформи й черга запитів", 2, 74, 3600],
      [34, "Співбесіда з інженером", 0, 97, 2400],
      [33, "Доступи Northwind: огляд ризиків", 1, 98, 3600],
    ] as const
  ).map(([id, title, group, hours, duration]) => ({
    id,
    kind: "meeting" as const,
    audio: `sample-${id}.wav`,
    group,
    title,
    started: new Date(Math.floor((Date.now() - hours * 3.6e6) / 8.64e7) * 8.64e7 + (id % 2 ? 9 : 10) * 3.6e6).toISOString(),
    duration,
    language: "uk",
    status: "done" as const,
    progress: 1,
    turns: 120,
    speakers: id === 34 ? ["Ostap", "SPEAKER_01"] : ["Marta", "Taras Petrenko", "SPEAKER_01"],
    summary: { ...summary, title },
  })),
  {
    id: 7,
    kind: "meeting",
    audio: "2026-09-28T19-40-00-Interview.m4a",
    group: 0,
    title: "Interview.m4a",
    started: new Date(Date.now() - 1.2e6).toISOString(),
    duration: 0,
    language: "",
    status: "queued",
    progress: 0,
    turns: 0,
  },
]
// Voice notes as the note prompt writes them: a text in the speaker's voice and
// dated to-dos, nothing else.
const day = (days: number, hour: number, minute = 0) => {
  const d = new Date()
  d.setDate(d.getDate() - days)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}
const iso = (days: number) => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d.toLocaleDateString("sv")
}
const note = (r: Partial<Recording> & { id: number }): Recording => ({
  kind: "note",
  audio: `sample-${r.id}.wav`,
  group: 0,
  title: `note ${r.id}.wav`,
  started: day(0, 9),
  duration: 20,
  language: "uk",
  status: "done",
  progress: 1,
  turns: 4,
  ...r,
})
const said: Record<number, string> = {
  9: "Так, це для себе. Треба перевірити, чи нічний бекап справді доходить до другого диска, бо минулого тижня він двічі падав без жодного листа.",
  10: "Е-е, щодо демо в четвер: показати спершу нотатки, потім пошук, і не забути вимкнути сповіщення.",
}
recordings.push(
  note({
    id: 6,
    title: "Доступ і батарейки",
    started: day(0, 14, 5),
    duration: 12,
    summary: {
      title: "Доступ і батарейки",
      overview: "Завтра зайти до Олега щодо доступу. У пʼятницю купити батарейки.",
      chapters: [],
      topics: [],
      decisions: [],
      open_questions: [],
      action_items: [
        { task: "Зайти до Олега щодо доступу", owner: "", due: iso(1), done: false },
        { task: "Купити батарейки", owner: "", due: iso(5), done: false },
      ],
    },
  }),
  note({
    id: 7,
    title: "Запис нотатки одразу в проєкт",
    started: day(1, 18, 20),
    duration: 41,
    group: 1,
    summary: {
      title: "Запис нотатки одразу в проєкт",
      overview:
        "Ідея для застосунку: коли я вже в проєкті й тисну запис, нотатка має одразу потрапляти в цей проєкт, щоб не перетягувати її потім руками.\n\nЦе для екрана проєкту, не для дока.",
      chapters: [],
      topics: [],
      decisions: [],
      open_questions: [],
      action_items: [],
    },
  }),
  note({
    id: 8,
    title: "Хостинг, бекапи і звіт",
    started: day(1, 9, 40),
    duration: 96,
    summary: {
      title: "Хостинг, бекапи і звіт",
      overview:
        "До 15-го оплатити хостинг — приблизно 40 доларів.\n\nПеренести бекапи на інший диск, але це не терміново. Що варто перевірити перед тим:\n- скільки місця займають знімки за місяць;\n- чи встигає копія за ніч;\n- чи приходить лист, коли копія падає.\n\nЗвіт Ірині здати у вівторок, бо в понеділок у неї вихідний.",
      chapters: [],
      topics: [],
      decisions: [],
      open_questions: [],
      action_items: [
        { task: "Оплатити хостинг — приблизно 40 доларів", owner: "", due: iso(-2), done: false },
        { task: "Здати звіт Ірині", owner: "", due: iso(2), done: true },
        { task: "Перевірити, чи пофіксили flaky test у pipeline", owner: "", due: "наступного тижня", done: false },
      ],
    },
  }),
  note({
    id: 9,
    title: "note 9.wav",
    started: day(4, 22, 10),
    duration: 18,
  }),
  note({
    id: 10,
    title: "note 10.wav",
    started: day(0, 16, 30),
    duration: 9,
    status: "summarising",
    progress: 0.9,
  }),
  note({
    id: 11,
    title: "note 11.wav",
    started: day(4, 8, 2),
    duration: 0,
    status: "failed",
    turns: 0,
    problem: "could not read the audio: no data chunk",
  }),
  note({ id: 12, title: "note 12.wav", started: day(4, 7, 55), duration: 3, turns: 0 }),
)
const rushed = new Set<number>()
// Names the app gave by itself in a meeting, and the yeses given since.
const guessed: Record<number, Record<string, number>> = { 1: { "Taras Petrenko": 0.72 } }
const vouched = new Set<string>()
let dictated = 0 // when a note began being dictated, 0 while none is
let meeting = 0 // when Record started a meeting, 0 while none records
let missed = "" // when one was last dropped as silent

const transcript = [
  { start: 42, end: 44, speaker: "Marta", text: "Привіт, привіт." },
  {
    start: 55,
    end: 59,
    speaker: "Marta",
    text: "Софія, ти вже повернулася з відпустки?",
  },
  {
    start: 72,
    end: 80,
    speaker: "Sofia",
    text: "Так, з понеділка. Навіть встигла розібрати пошту.",
  },
  {
    start: 282,
    end: 291,
    speaker: "Sofia",
    text: "Вчора розбиралася з тестовою базою, сьогодні вже почала писати скрипти.",
  },
  {
    start: 441,
    end: 452,
    speaker: "Taras Petrenko",
    text: "Продукт повністю не закриваємо — обмежуємо для зовнішнього світу, доступ лишається через VPN.",
  },
]

const notes: Sticky[] = [
  {
    id: 1,
    recording: 1,
    project: 0,
    text: "Перевірити доступ через VPN перед демонстрацією.\n\nНе забути зовнішню команду.",
    colour: "lime",
    at: 441,
  },
  {
    id: 2,
    recording: 1,
    project: 0,
    text: "Попросити Софію показати контрольну вибірку — важливо звірити джерела.",
    colour: "blue",
    at: 282,
  },
  {
    id: 3,
    recording: 1,
    project: 0,
    text: "Ідея для наступної зустрічі: пройти весь шлях нового користувача.",
    colour: "pink",
    at: 0,
  },
  {
    id: 4,
    recording: 1,
    project: 0,
    text: "Мої питання\nХто погоджує IP-діапазони?\nКоли фінальний перегляд?",
    colour: "orange",
    at: 0,
  },
  {
    id: 5,
    recording: 0,
    project: 1,
    text: "Підготувати матеріали для спільного рев’ю.",
    colour: "blue",
    at: 0,
  },
]
let nextNote = 6
const deleted = new Set<number>()
let held = false
let until = "" // a pause asked for by hand
export const sample = {
  SearchKnowledge: async (q: string, semantic: boolean) =>
    [
      ...transcript.map((t, i) => ({
        key: "t" + i,
        kind: "transcript",
        recording: 1,
        project: 0,
        note: 0,
        title: summary.title,
        start: t.start,
        text: t.text,
      })),
      ...notes.map((n) => ({
        key: "n" + n.id,
        kind: "note",
        recording: n.recording,
        project: n.project,
        note: n.id,
        title: n.project ? "Northwind" : summary.title,
        start: 0,
        text: n.text,
      })),
      {
        key: "s1",
        kind: "summary",
        recording: 1,
        project: 0,
        note: 0,
        title: summary.title,
        start: 0,
        text: summary.overview,
      },
      {
        key: "p1",
        kind: "project",
        recording: 0,
        project: 1,
        note: 0,
        title: "Northwind",
        start: 0,
        text: "Доступ лишається через VPN. Матеріали готуються до спільного рев’ю.",
      },
    ].filter((h) => semantic || h.text.toLowerCase().includes(q.toLowerCase())),
  AskKnowledge: async (q: string) => {
    await new Promise((r) => setTimeout(r, 650))
    return {
      text: "Доступ до продукту залишили через VPN. У нотатках є нагадування перевірити цей доступ перед демонстрацією, а в проєкті — підготувати матеріали до рев’ю.",
      sources: (await sample.SearchKnowledge(q, true)).slice(3, 9),
    }
  },
  Playing: async () => {},
  Notes: async (r: number, p: number) =>
    notes
      .filter((n) => (r ? n.recording === r : n.project === p))
      .map((n) => ({ ...n })),
  PutNote: async (n: Sticky) => {
    const saved = { ...n, id: n.id || nextNote++ }
    const i = notes.findIndex((x) => x.id === saved.id)
    if (i >= 0) notes[i] = saved
    else notes.push(saved)
    return { ...saved }
  },
  RemoveNote: async (id: number) => {
    const i = notes.findIndex((n) => n.id === id)
    if (i >= 0) notes.splice(i, 1)
  },
  EditAction: async (id: number, index: number, a: Action) => {
    const r = recordings.find((r) => r.id === id)
    if (!r) return
    r.summary ??= {
      title: r.title,
      overview: "",
      chapters: [],
      decisions: [],
      action_items: [],
      open_questions: [],
      topics: [],
    }
    r.summary.action_items ??= []
    if (index < 0) r.summary.action_items.push({ ...a })
    else r.summary.action_items[index] = { ...a }
  },
  ExactSearch: async (q: string) => sample.Search(q),
  PreviewSummary: async () => {
    await new Promise((r) => setTimeout(r, 4000))
    return {
      ...summary,
      overview:
        "Узгодили доступ до продукту через VPN. Софія продовжує роботу над скриптами, Марта готує пакет матеріалів для Northwind. IP-діапазони ще потребують уточнення.",
    }
  },
  AcceptSummary: async (id: number, _before: Summary, after: Summary) => {
    const r = recordings.find((r) => r.id === id)
    if (r) r.summary = structuredClone(after)
  },
  Recent: async () => recordings.filter((r) => !deleted.has(r.id)),
  VoiceNotes: async (): Promise<VoiceNote[]> =>
    recordings
      .filter((r) => r.kind === "note" && !deleted.has(r.id))
      .sort((a, b) => b.started.localeCompare(a.started))
      .map((r) => ({
        ...r,
        said: r.summary ? "" : (said[r.id] ?? ""),
        wait: r.status === "queued" ? "next" : "",
        until: "",
      })),
  // A dictated note goes through the queue in a few seconds here; one under a
  // second is dropped as silent, as the recorder drops one nothing was said into.
  Dictate: async () => {
    if (!dictated) {
      dictated = Date.now()
      until = ""
      return
    }
    const seconds = (Date.now() - dictated) / 1000
    dictated = 0
    if (seconds < 1) {
      missed = new Date().toISOString()
      return
    }
    const r = note({ id: 100 + recordings.length, started: new Date().toISOString(), duration: seconds, status: "queued", progress: 0, turns: 0 })
    recordings.push(r)
    const step = (ms: number, patch: Partial<Recording>, text?: string) =>
      setTimeout(() => {
        Object.assign(r, patch)
        if (text) said[r.id] = text
      }, ms)
    step(1200, { status: "transcribing", progress: 0.4 })
    step(2600, { status: "summarising", progress: 0.9, turns: 2 }, "Е-е, нагадати собі: у середу о десятій стоматолог на Хрещатику.")
    step(5200, {
      status: "done",
      progress: 1,
      title: "Стоматолог у середу",
      summary: {
        title: "Стоматолог у середу",
        overview: "У середу о десятій — стоматолог на Хрещатику.",
        chapters: [],
        topics: [],
        decisions: [],
        open_questions: [],
        action_items: [{ task: "Прийти до стоматолога на Хрещатику о десятій", owner: "", due: iso(3), done: false }],
      },
    })
  },
  Jot: async (text: string) => {
    if (!meeting) throw new Error("Запис уже завершився: додайте нотатку в самій зустрічі")
    notes.push({ id: nextNote++, recording: 1, project: 0, text, colour: "lime", at: 0 })
  },
  Working: async () =>
    recordings.filter(
      (r) =>
        !deleted.has(r.id) &&
        (r.status === "transcribing" || r.status === "summarising"),
    ),
  Open: async (id: number): Promise<Meeting> => {
    const r = recordings.find((r) => r.id === id) ?? recordings[0]
    const until = new Date()
    until.setHours(19, 0, 0, 0)
    const queued = r.status === "queued"
    return {
      ...r,
      guesses: { ...guessed[r.id] },
      transcript: queued ? [] : r.id > 30 && r.id < 40 ? talk(r) : transcript,
      wait: !queued ? "" : rushed.has(r.id) ? "next" : "time",
      until: until.toISOString(),
    }
  },
  Rush: async (id: number) => {
    rushed.add(id)
  },
  Backlog: async () =>
    recordings.filter((r) => r.status === "queued" && !rushed.has(r.id) && !deleted.has(r.id)).length,
  RushAll: async () => {
    const asked = recordings.filter((r) => r.status === "queued" && !rushed.has(r.id))
    asked.forEach((r) => rushed.add(r.id))
    return asked.length
  },
  Search: async (q: string) =>
    [
      {
        recording: 1,
        title: summary.title,
        start: 441,
        speaker: "Taras Petrenko",
        text: transcript[4].text,
      },
      {
        recording: 1,
        title: summary.title,
        start: 282,
        speaker: "Sofia",
        text: transcript[3].text,
      },
    ].filter((h) =>
      h.text
        .toLowerCase()
        .includes(String(q).toLowerCase().split(/\s+/).pop() ?? ""),
    ),
  Ask: async (): Promise<Answer> => ({
    text: "Домовилися не закривати продукт повністю, а обмежити доступ для зовнішнього світу через VPN. Питання з безпекою планують закрити до 3-го числа.",
    sources: [
      {
        recording: 1,
        title: summary.title,
        start: 441,
        speaker: "Taras Petrenko",
        text: transcript[4].text,
      },
      {
        recording: 1,
        title: summary.title,
        start: 282,
        speaker: "Sofia",
        text: transcript[3].text,
      },
    ],
  }),
  Rename: async () => {},
  Confirm: async (id: number, name: string) => {
    delete guessed[id]?.[name]
    vouched.add(`${id} ${name}`)
  },
  Reject: async (id: number, name: string) => {
    delete guessed[id]?.[name]
  },
  Paint: async () => {},
  Loose: async () => 12,
  Span: async () =>
    recordings.map((r) => ({
      id: r.id,
      kind: r.kind,
      started: r.started,
      duration: r.duration,
      folder: r.group,
    })),
  TickItem: async (_group: number, id: number, done: boolean) => {
    const it = sampleWork.find((w) => w.item === id)
    if (it) {
      it.done = done
      it.state = done ? "done" : "open"
    }
  },
  SetItemsState: async (_group: number, ids: number[], state: string) => {
    for (const w of sampleWork) {
      if (ids.includes(w.item)) {
        w.state = state
        w.done = state === "done" || state === "dropped"
      }
    }
  },
  PinItem: async () => {},
  // A rebuild in design mode takes the time a real one feels like, so the
  // waiting state is something that can actually be looked at.
  RebuildProject: async () => {
    for (folded = 0; folded < 12; folded++)
      await new Promise((r) => setTimeout(r, 600))
    missing = 0
  },
  Moment: async (_id: number, text: string) => (text.length % 6) * 120 + 180,
  Standing: async () => ({
    written: folded > 0,
    folded,
    missing,
    status:
      folded > 0
        ? "Міграцію узгоджено, чекає на ревʼю безпеки. Доступ лишається через VPN — рішення від 5 вересня скасувало попереднє. Дві речі прострочені, обидві на боці безпеки."
        : "",
    portrait:
      folded > 0
        ? {
            about:
              "Northwind — внутрішня платформа синхронізації замовлень із CRM та аналітичної звітності для операційної команди й двох зовнішніх підрядників. Система забирає дані через Python-скрипти імпорту, нормалізує незакриті угоди в окремий статус і віддає звіти через захищений веб-інтерфейс за VPN.",
            built: [
              "Автоматичний імпорт замовлень із CRM (12 тис. записів) із щоденним оновленням",
              "Ізоляція доступу за корпоративним VPN для внутрішньої команди та підрядників",
              "Пакет технічної та безпекової документації для аудиту Northwind",
            ],
            building: [
              "Обробка 4% записів без дати закриття через окремий статус замість відкидання",
              "Гранулярна рольова модель доступу між операційною командою та підрядниками",
              "Фінальний перелік дозволених IP-діапазонів для правил брандмауера",
            ],
            reworked: [
              "Відкритий публічний доступ → переведено на роботу виключно через VPN через вимоги безпеки",
              "Відкидання записів без дати закриття → перероблено на окремий статус, щоб не занижувати обсяги в звітах",
            ],
          }
        : null,
    steps:
      folded > 0
        ? [
            {
              recording: 1,
              when: recordings[0].started,
              note: "Узгодили доступ лише через VPN, вирішили позначати 4% CRM-записів без дати закриття окремим статусом і доповнити пакет Northwind розділом про зберігання даних.",
            },
            {
              recording: 21,
              when: recordings[7]?.started ?? recordings[1].started,
              note: "Перевірили готовність міграції бази та розгортання платформи у новому регіоні.",
            },
          ]
        : [],
    seen: folded > 0 ? [1, 21] : [],
    meetings: 12,
    hours: 8.4,
    first: recordings[3].started,
    last: recordings[0].started,
    work: sampleWork.map((w) => ({ ...w })),
    decisions: [
      {
        item: 3,
        state: "standing",
        by: "",
        pinned: false,
        stream: "Доступ",
        text: "Доступ лишається через VPN",
        owner: "",
        due: "",
        done: false,
        times: 2,
        from: 1,
        index: -1,
        when: recordings[0].started,
      },
      {
        item: 4,
        state: "overturned",
        by: "Доступ лишається через VPN",
        pinned: false,
        stream: "Доступ",
        text: "Відкрити продукт назовні",
        owner: "",
        due: "",
        done: true,
        times: 1,
        from: 2,
        index: -1,
        when: recordings[1].started,
      },
    ],
    questions: [
      {
        item: 5,
        state: "open",
        by: "",
        pinned: false,
        stream: "Доступ",
        text: "Які IP-діапазони віддаємо назовні",
        owner: "",
        due: "",
        done: false,
        times: 3,
        from: 2,
        index: -1,
        when: recordings[1].started,
      },
    ],
    brief:
      folded > 0
        ? {
            headline:
              "Міграцію узгоджено і вона чекає на ревʼю безпеки. Доступ лишається лише через VPN; дві речі на боці безпеки прострочені.",
            streams: [
              {
                name: "Доступ",
                state: "Публічного доступу не буде: лише VPN. Лишилось визначити, які IP-діапазони віддаємо назовні.",
                lines: [5],
              },
              {
                name: "Ролі",
                state: "Перелік ролей чекає на погодження з безпекою; тричі згадували, досі без відповіді.",
                lines: [1],
              },
            ],
            decisions: [3],
            attention: [{ id: 1, why: "тричі згадано, ніхто не закрив" }],
            made: recordings[0].started,
          }
        : null,
    topics: [
      { topic: "безпека", count: 9, last: recordings[0].started },
      { topic: "Northwind", count: 6, last: recordings[0].started },
      { topic: "рольова модель", count: 5, last: recordings[1].started },
      { topic: "VPN", count: 4, last: recordings[0].started },
      { topic: "скрипти", count: 3, last: recordings[2].started },
      { topic: "міграція", count: 3, last: recordings[1].started },
      { topic: "IP-діапазони", count: 2, last: recordings[0].started },
      { topic: "документи", count: 2, last: "2026-06-01T10:00:00Z" },
      { topic: "бюджет", count: 1, last: "2026-05-01T10:00:00Z" },
      { topic: "найм", count: 1, last: recordings[2].started },
    ],
    links: [
      { a: "безпека", b: "VPN", n: 4 },
      { a: "безпека", b: "Northwind", n: 3 },
      { a: "рольова модель", b: "безпека", n: 3 },
      { a: "Northwind", b: "документи", n: 2 },
      { a: "скрипти", b: "міграція", n: 2 },
      { a: "VPN", b: "IP-діапазони", n: 2 },
      { a: "рольова модель", b: "міграція", n: 1 },
      { a: "бюджет", b: "найм", n: 1 },
    ],
    people: [
      {
        name: "Taras Petrenko",
        seconds: 5400,
        meetings: 9,
        last: recordings[0].started,
      },
      {
        name: "Sofia",
        seconds: 2100,
        meetings: 4,
        last: recordings[2].started,
      },
    ],
  }),
  PaintPerson: async () => {},
  RenameGroup: async () => {},
  Samples: async (name: string) => [
    {
      recording: 1,
      speaker: name,
      confirmed: true,
      title: summary.title,
      audio: "sample-1.wav",
      start: 282,
      finish: 301,
    },
    {
      recording: 2,
      speaker: name,
      confirmed: vouched.has(`2 ${name}`),
      title: "Планування спринту 14",
      audio: "sample-2.wav",
      start: 40,
      finish: 66,
    },
  ],
  Appearances: async () => [
    { id: 1, name: "Northwind", count: 8, colour: "" },
    { id: 0, name: "", count: 2, colour: "" },
  ],
  // Mutates the row so that renaming can actually be judged in design mode
  // rather than snapping back to the model's title on the next read.
  Retitle: async (id: number, title: string) => {
    const r = recordings.find((x) => x.id === id)
    if (r) r.title = title
  },
  SaveNote: async (id: number, note: string) => {
    const r = recordings.find((r) => r.id === id)
    if (r) r.note = note
  },
  Delete: async (id: number) => {
    deleted.add(id)
  },
  Import: async () => recordings[0],
  RevealFolder: async () => {},
  Settings: async (): Promise<Settings> => ({
    language: "uk",
    transcriber: "whisper" as const,
    openaiKey: "sk-demo",
    openaiModel: "gpt-5.4-mini",
    summarise: "meetings" as const,
    keepNotes: false,
    autoProjects: true,
    autoModel: "gpt-6-luna",
    updates: true,
    density: "compact",
    listening: true,
    system: true,
    startSpeech: 20,
    quietEnds: 180,
    preroll: 300,
    keepAudioDays: 30,
    aiProvider: "copilot" as const,
    copilotModel: "",
    localModel: "",
    transcribe: "at" as const,
    transcribeAt: "19:00",
    threads: 0,
    auto: 8,
    cores: 16,
    uiLanguage: "uk" as const,
    embeddings: "local" as const,
    folder: "/Users/you/MeetingTranscriber",
  }),
  AIStatus: async () => ({
    ready: true,
    searchable: false,
    fetching: "Qwen3 Embedding 0.6B",
    fraction: 0.42,
    indexing: "",
    indexed: 0,
    signingIn: false,
    said: [],
    problem: "",
  }),
  SpeechStatus: async () => ({ stage: "ready", what: "", fraction: 0, done: 0, total: 0 }),
  Tune: async () => {},
  Copilot: async () => ({
    login: "octocat",
    models: [
      { id: "claude-sonnet-5", name: "Claude Sonnet 5", enabled: true },
      { id: "claude-haiku-4.5", name: "Claude Haiku 4.5", enabled: true },
      { id: "gpt-6-astra", name: "GPT-6 Astra", enabled: true },
      { id: "gpt-5.6-terra", name: "GPT-5.6 Terra", enabled: true },
      { id: "claude-opus-5.5", name: "Claude Opus 5.5", enabled: true },
      { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", enabled: true },
      { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", enabled: false },
      { id: "gpt-6-sol", name: "GPT-6 Sol", enabled: true },
      { id: "grok-4.7", name: "Grok 4.7", enabled: true },
    ],
  }),
  ConnectCopilot: async () => {},
  Hold: async (on: boolean) => {
    held = on
  },
  Actions: async (done: boolean) =>
    recordings
      .filter((r) => !deleted.has(r.id))
      .flatMap((r) =>
        (r.summary?.action_items ?? []).map((a, index) => ({
          ...a,
          recording: r.id,
          kind: r.kind,
          index,
          title: r.title,
          started: r.started,
          mine: a.owner === "Marta",
        })),
      )
      .concat(older)
      .filter((a) => done || !a.done),
  Tick: async (id: number, index: number, done: boolean) => {
    const a = recordings.find((r) => r.id === id)?.summary?.action_items?.[
      index
    ]
    if (a) a.done = done
  },
  Markdown: async () => "# " + summary.title + "\n\n" + summary.overview,
  SaveSettings: async () => {},
  Rhythm: async (days: number) => {
    const monday = new Date()
    monday.setHours(0, 0, 0, 0)
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
    const hours = [3.2, 5.5, 4.1, 6.8, 2.0, 0.6, 5.2, 7.4, 6.1, 4.8, 5.9, 3.7]
    return {
      weeks: hours.map((h, i) => ({
        start: new Date(monday.getTime() - (11 - i) * 7 * 864e5).toISOString(),
        hours: h,
        meetings: Math.round(h * 1.6),
        decisions: Math.round(h * 1.3),
        commitments: Math.round(h * 2),
      })),
      clock: Array.from({ length: 7 }, (_, d) =>
        Array.from({ length: 24 }, (_, h) =>
          d < 5 && h >= 9 && h <= 17 ? ((d * 7 + h * 13) % 5 === 0 ? 0 : ((d + h) % 4) * 25) : 0,
        ),
      ),
      voices: [
        { speaker: "Marta", seconds: 4200 * days },
        { speaker: "Taras Petrenko", seconds: 2900 * days },
        { speaker: "Sofia", seconds: 1500 * days },
        { speaker: "", seconds: 900 * days },
      ],
    }
  },
  Update: async () => ({
    current: "1.3.0",
    available: {
      version: "1.4.0",
      notes: "## New\n\n- Update from inside the app.\n- AI usage and cost in Settings.\n\n## Fixed\n\n- Topics show in the reader.",
      page: "https://example.test/release",
    },
    checked: new Date().toISOString(),
    stage: "",
    fraction: 0,
    problem: "",
    installable: true,
  }),
  CheckUpdate: async () => {},
  InstallUpdate: async () => {},
  RestartToUpdate: async () => {},
  Usage: async (days: number) => {
    const daily = Array.from({ length: days }, (_, i) => {
      const calls = i % 5 === 0 ? 0 : (i * 7) % 11
      return {
        day: new Date(Date.now() - (days - 1 - i) * 864e5).toISOString().slice(0, 10),
        calls,
        tokens: calls * 9000,
        cost: calls * 0.008,
        credits: 0,
      }
    })
    return {
      days,
      daily,
      cost: 1.42,
      credits: 36.5,
      models: [
        { provider: "openai", model: "gpt-5.4-mini", calls: 84, failed: 2, input: 910000, output: 62000, credits: 0, seconds: 412, cost: 0.96, priced: true },
        { provider: "copilot", model: "claude-sonnet-4.5", calls: 21, failed: 0, input: 240000, output: 18000, credits: 36.5, seconds: 190, cost: 0, priced: false },
        { provider: "local", model: "chat.gguf", calls: 9, failed: 0, input: 51000, output: 4000, credits: 0, seconds: 300, cost: 0, priced: false },
      ],
    }
  },
  State: async () => ({
    stage: "ready" as const,
    what: "",
    fraction: 1,
    done: 0,
    total: 0,
  }),

  // The strip is only there while something records.
  Listening: () => ({
    phase:
      location.hash === "#strip" || dictated || meeting
        ? held
          ? "held"
          : "recording"
        : Date.parse(until) > Date.now()
          ? "paused"
          : "listening",
    until: Date.parse(until) > Date.now() ? until : undefined,
    asked: !!(dictated || meeting),
    kind: dictated ? "note" : "meeting",
    elapsed: dictated || meeting ? Math.floor((Date.now() - (dictated || meeting)) / 1000) : 0,
    quiet: 0,
    system: true,
    problem: "",
    dictating: !!dictated,
    missed: missed || undefined,
  }),
  Summaries: () => true,
  MCPStatus: async () => ({
    status: "running" as const,
    url: "http://127.0.0.1:8765/mcp",
    command:
      "/Applications/Meeting Transcriber.app/Contents/MacOS/MeetingTranscriber",
    problem: "",
  }),
  Waveform: async () =>
    Array.from({ length: 300 }, (_, i) =>
      Math.max(
        0,
        0.35 +
          0.4 * Math.sin(i / 7) +
          0.25 * Math.sin(i / 2.3) * (i % 11 < 7 ? 1 : 0.2),
      ),
    ),
  Groups: async () =>
    [...sampleGroups].sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.count - a.count,
    ),
  PinGroup: async (id: number, pinned: boolean) => {
    const g = sampleGroups.find((x) => x.id === id)
    if (g) g.pinned = pinned
  },
  NewGroup: async (name: string) => {
    const g = {
      id: Math.max(...sampleGroups.map((x) => x.id), 0) + 1,
      name,
      count: 0,
      colour: "",
      pinned: false,
    }
    sampleGroups.push(g)
    return g
  },
  File: async (id: number, group: number) => {
    const r = recordings.find((r) => r.id === id)
    if (r) Object.assign(r, { group, filed: "hand", guess: 0, score: 0 })
  },
  Pairs: async () => pairs,
  Apart: async (second: number) => void (pairs = pairs.filter((p) => p.second !== second)),
  Join: async (first: number, second: number) => {
    const a = recordings.find((r) => r.id === first)!, b = recordings.find((r) => r.id === second)!
    pairs = pairs.filter((p) => p.second !== second).map((p) => (p.first === second ? { ...p, first: 900 + second } : p))
    halves.set(900 + second, [a, b])
    recordings.splice(recordings.indexOf(b), 1)
    recordings.splice(recordings.indexOf(a), 1, { ...a, id: 900 + second, duration: a.duration + b.duration, parts: 2 })
    return 900 + second
  },
  Unjoin: async (id: number) => {
    const [a, b] = halves.get(id)!
    recordings.splice(recordings.findIndex((r) => r.id === id), 1, b, a)
    return a.id
  },
  Missing: async () => [unwritten, writing ? unwritten : 0, 12.8, ""],
  MissingPrice: async () => ({ day: "", provider: "copilot", model: "", calls: 0, failed: 0, input: 0, output: 0, credits: 6.2, seconds: 700, cost: 0, priced: false }),
  WriteMissing: async () => {
    writing = true
    const tick = setInterval(() => {
      unwritten--
      if (!unwritten) clearInterval(tick)
    }, 900)
  },
  Filings: async () => [
    { id: 6, at: day(0, 13, 24), recording: 1, kind: "meeting", title: summary.title, project: 1, score: 0.93, how: "auto", why: "Доступи й безпека Northwind, та сама команда", filed: "auto", now: 1 },
    { id: 5, at: day(0, 11, 2), recording: 20, kind: "meeting", title: "Ліміти моделей і черга запитів", project: 2, score: 0.71, how: "guess", why: "Черга запитів до моделей, але згадано й Northwind", filed: "guess", now: 0 },
    { id: 4, at: day(1, 18, 40), recording: 2, kind: "meeting", title: "Сімейні плани на свята", project: 0, score: 0.98, how: "none", why: "Приватна розмова про свята", filed: "none", now: 0 },
    { id: 3, at: day(1, 16, 5), recording: 21, kind: "meeting", title: "Розгортання платформи в новому регіоні", project: 2, score: 0.88, how: "auto", why: "Розгортання платформи", filed: "hand", now: 2 },
    { id: 2, at: day(3, 12, 10), recording: 2, kind: "meeting", title: "Планування спринту 14", project: 1, score: 0.64, how: "guess", why: "Спринт команди без назви продукту", filed: "hand", now: 2 },
    { id: 1, at: day(4, 10, 30), recording: 2, kind: "meeting", title: "Співбесіда", project: 2, score: 0.55, how: "guess", why: "Кандидат у команду платформи", filed: "hand", now: 0 },
  ],
  Sorting: async () => [sorting.left, sorting.done, sorting.total, sorting.problem],
  TrySort: async () => {
    await new Promise((r) => setTimeout(r, 1400))
    sorting.left--
    return [
      { ...recordings[4], title: "Огляд доступів після міграції", group: 1, filed: "auto", guess: 1, score: 0.91 },
      { day: "", provider: "copilot", model: "gpt-6.1-sol", calls: 1, failed: 0, input: 2779, output: 119, credits: 0.81, seconds: 11, cost: 0, priced: false },
      sorting.left,
    ]
  },
  SortAll: async () => {
    sorting = { ...sorting, done: 0, total: sorting.left, problem: "" }
    const tick = setInterval(() => {
      sorting.done++
      sorting.left--
      if (sorting.done >= sorting.total) {
        sorting = { ...sorting, done: 0, total: 0 }
        clearInterval(tick)
      }
    }, 1500)
  },
  RebuildPrice: async () => ({ day: "", provider: "copilot", model: "", calls: 15, failed: 0, input: 0, output: 0, credits: 54.3, seconds: 290, cost: 0, priced: false }),
  DropGroup: async () => {},
  InGroup: async (id: number) =>
    recordings.filter((r) => !deleted.has(r.id) && r.group === id),
  Bin: async () => recordings.filter((r) => deleted.has(r.id)),
  Restore: async (id: number) => {
    deleted.delete(id)
  },
  EmptyBin: async () => {
    for (let i = recordings.length - 1; i >= 0; i--)
      if (deleted.has(recordings[i].id)) recordings.splice(i, 1)
    deleted.clear()
    return "Кошик очищено"
  },
  Again: async () => {},
  ThisIsMe: async () => 6,
  Reindex: async () => ({ meaning: 486, words: 0 }),
  Tidy: async () => ({ files: 3, mb: 412, kept: false }),

  Analytics: async (id: number) =>
    id === 3
      ? {
          speech: 190,
          silence: 24,
          overlap: 0,
          words: 402,
          pace: 127.0,
          balance: 0,
          speakers: [
            {
              speaker: "You",
              seconds: 190,
              share: 1,
              turns: 31,
              longest: 41,
              words: 402,
              pace: 127,
              questions: 2,
            },
          ],
          busiest: Array.from({ length: 48 }, (_, i) => ({
            at: i * 4.5,
            words: Math.round(20 + 14 * Math.sin(i / 3)),
          })),
        }
      : {
          speech: 1490,
          silence: 310,
          overlap: 46,
          words: 3120,
          pace: 125.6,
          balance: 0.87,
          speakers: [
            {
              speaker: "Marta",
              seconds: 700,
              share: 0.45,
              turns: 61,
              longest: 92,
              words: 1520,
              pace: 130.3,
              questions: 14,
            },
            {
              speaker: "Sofia",
              seconds: 540,
              share: 0.35,
              turns: 48,
              longest: 71,
              words: 1080,
              pace: 120.0,
              questions: 5,
            },
            {
              speaker: "Taras Petrenko",
              seconds: 310,
              share: 0.2,
              turns: 44,
              longest: 38,
              words: 520,
              pace: 100.6,
              questions: 9,
            },
          ],
          busiest: Array.from({ length: 48 }, (_, i) => ({
            at: i * 37.5,
            words: Math.round(40 + 55 * Math.sin(i / 4) + (i % 5) * 9),
          })),
        },

  People: async () =>
    (
      [
        ["Marta", 6, 2, 12],
        ["Sofia", 4, 4, 9],
        ["Taras Petrenko", 8, 0, 21],
      ] as const
    ).map(([name, samples, sure, meetings], i) => ({
      id: i + 1,
      name,
      samples,
      meetings,
      colour: "",
      sources: Array.from({ length: samples }, (_, j) => ({ confirmed: j < sure })),
    })),
  Forget: async () => {},
  Summarise: async () => {},

  Live: () => [
    {
      at: 12,
      who: "them",
      text: "Софія, ти вже повернулася з відпустки?",
    },
    { at: 21, who: "you", text: "Так, з понеділка. Я вже дивлюся на скрипти." },
    {
      at: 34,
      who: "them",
      text: "Добре, тоді давай о четвертій зберемося і подивимося баги.",
    },
  ],

  Brief: async (days: number) => ({
    since: new Date(Date.now() - days * 864e5).toISOString(),
    minutes: 148,
    skipped: 7,
    spared: 63,
    meetings: [],
    voices: ["Taras Petrenko", "Marta", "Sofia"],
    decided: [
      {
        recording: 1,
        title: summary.title,
        started: new Date(Date.now() - 3e6).toISOString(),
        text: "Продукт не закривають повністю, а обмежують для зовнішнього світу; доступ лишиться через VPN.",
      },
      {
        recording: 1,
        title: summary.title,
        started: new Date(Date.now() - 3e6).toISOString(),
        text: "Питання з безпекою планують закрити до 3-го числа.",
      },
    ],
    mine: [
      {
        recording: 1,
        title: summary.title,
        started: new Date(Date.now() - 3e6).toISOString(),
        index: 0,
        task: "Продовжити розбиратися зі скриптами для витягування даних",
        owner: "Sofia",
        due: "",
        done: false,
      },
      {
        recording: 1,
        title: summary.title,
        started: new Date(Date.now() - 3e6).toISOString(),
        index: 1,
        task: "Додати матеріали відповіді на запитання Northwind",
        owner: "Marta",
        due: "сьогодні",
        done: false,
      },
    ],
    overdue: [
      {
        recording: 2,
        title: "Планування спринту 14",
        started: new Date(Date.now() - 5 * 864e5).toISOString(),
        index: 0,
        task: "Узгодити перелік ролей із безпекою",
        owner: "Taras Petrenko",
        due: "цього тижня",
        done: false,
      },
    ],
    nagging: [
      {
        text: "Які саме IP-діапазони треба вказати для обмежень доступу?",
        times: 3,
        said: [
          {
            recording: 1,
            title: summary.title,
            started: new Date(Date.now() - 3e6).toISOString(),
            text: "",
          },
          {
            recording: 2,
            title: "Планування спринту 14",
            started: new Date(Date.now() - 5 * 864e5).toISOString(),
            text: "",
          },
          {
            recording: 3,
            title: "Планування спринту",
            started: new Date(Date.now() - 12 * 864e5).toISOString(),
            text: "",
          },
        ],
      },
    ],
  }),
  Record: () => {
    until = ""
    if (dictated) return void sample.Dictate()
    meeting = meeting ? 0 : Date.now()
  },
  PauseFor: (minutes: number) => {
    until = minutes ? new Date(Date.now() + minutes * 60e3).toISOString() : ""
  },
}

// Stress fixtures are development-only, for reviewing real responsive components.
if (new URLSearchParams(location.search).has("stress")) {
  const people = [
    "Марта",
    "Софія",
    "Тарас",
    "Марія",
    "Андрій",
    "Софія",
    "Остап",
    "Юлія",
    "Сергій",
    "Катерина",
  ]
  recordings[0].speakers = people
  transcript.splice(
    0,
    transcript.length,
    ...Array.from({ length: 120 }, (_, i) => ({
      start: i * 12,
      end: i * 12 + 9,
      speaker: people[i % people.length],
      text: `${i + 1}. Перевіряємо зміни в доступі та підготовку документів. Важливо узгодити це з командою до наступної зустрічі.`,
    })),
  )
  sample.Groups = async () =>
    Array.from({ length: 24 }, (_, i) => ({
      id: i + 1,
      name: i === 0 ? "Northwind" : `Проєкт ${String(i + 1).padStart(2, "0")}`,
      count: i + 3,
      colour: "",
      pinned: i < 3,
    }))
  for (let i = 0; i < 8; i++)
    notes.push({
      id: nextNote++,
      recording: 1,
      project: 0,
      text: `Додаткова нотатка ${i + 1}. Зберегти контекст і перевірити домовленості.`,
      colour: ["lime", "blue", "pink", "orange"][i % 4],
      at: 0,
    })
}
