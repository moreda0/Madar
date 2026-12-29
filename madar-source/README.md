# مدار (Madar)

إدارة المهام والحضور لكل شركاتك في مكان واحد. تطبيق ويب يتثبت على اللابتوب والموبايل (PWA)، عربي من اليمين للشمال.

## اللي فيه
- شركات متعددة + شاشة "اليوم" موحدة وفلتر لكل شركة بلونها
- هيكل تنظيمي: شركة ← قطاعات ← إدارات ← فرق، ومدير لكل وحدة
- صلاحيات: مدير عام / مدير / مشاهد / موظف (الشخص ممكن يبقى في أكتر من شركة بصلاحيات مختلفة)
- أي موظف يقدر يطلب مهمة من أي حد في نفس الشركة، والطلب ده بره درجة الأداء (`peer`، والسيرفر هو اللي بيحدده)
- مهمة واحدة لمجموعة موظفين أو قسم كامل: كل واحد بتنزله نسخته. وكل خطوة ممكن يبقى ليها مسؤول وميعاد (`src/lib/steps.ts` و`private.guard_steps`)، والمهمة اللي اتأخرت بتاخد نسبة خطواتها اللي خلصت في ميعادها
- مرفقات على المهام لحد 20 ميجا للملف، بتتحفظ على أودو بتاع الشركة (`supabase/files.sql` و`madar-files`)، واللي بيشوف المهمة بس هو اللي بيشوف ملفاتها. واللي بيكتب المهمة يقدر يعلّم «لازم صورة» (`needsPhoto`)، فمتتسلمش غير بصورة من اللي بينفذها
- المراجعة والاستلام: المهمة اللي حد كلّف بيها موظف ما تتقفلش غير لما مراجعه يراجعها وصاحب مدار يستلمها (`src/lib/review.ts` و`private.settle_review`). المراجع بيتحدد لكل موظف في الفريق، واللي مالوش مراجع شغله بيوصل لصاحب مدار على طول
- قوالب مهام: خطوات جاهزة للشغل اللي بيتكرر، بمسؤول وميعاد لكل خطوة (`src/lib/templates.ts`). محفوظة على سجل الشركة نفسه (`taskTemplates`)، فالكل يستخدمها والمدير العام بس يعدّلها
- «اتشافت»: اللي طلب المهمة ومديرين الموظف بيشوفوا فتحها إمتى، والموظف مكتوبله كده جوه المهمة. والإعلانات: المدير العام بس يبعتها لناس من شركته، وتفضل فوق كل صفحة لحد ما كل واحد يدوس «قريت» (`src/lib/receipts.ts`). الاتنين محتاجين `sync.sql` يتشغّل قبل الموقع الجديد، و`SEEN_SINCE` يتكتب فيها وقت النشر.
- كذا مهمة بالكلام مرة واحدة: مدار بيقسمهم بمواعيدهم والمسؤول عن كل واحدة، والشخص بيراجعهم قبل الحفظ (`src/components/VoiceTasks.tsx`)
- نقل موظف من شركة لشركة، أو إضافته في الاتنين، من خانة «الشركة» جنب اسمه في الفريق (لصاحب مدار بس)
- مهام: قائمة، كانبان بالسحب، تقويم شهري، مهام فرعية، تعليقات، أولوية، ميعاد وتذكير
- تنبيهات داخل التطبيق + إشعارات الجهاز: تكليف، تعليق، تغيير حالة، تذكير قبل الميعاد، تأخير، وتذكير كل 10 دقايق بالمهام المفتوحة في مواعيد الشغل، وملخص آخر يوم الشغل لصاحب مدار (`src/lib/daily.ts`)
- حضور وانصراف بالموقع (GPS + نطاق حول المقر) أو بكود QR / كود يدوي (السيرفر بيراجع الكود)، مربوط بخطة مهام اليوم، ولوحة حضور الفريق للمديرين
- إجازات بطلب وموافقة، تقييم شهري وسنوي وترقيات، ومؤشرات متدرجة بتتحسب بعد اعتماد المدير
- تقرير شهري Excel لكل اللي المدير بيشوفهم، من الأداء > الفريق (`src/lib/report.ts`، بنفس أرقام `performance.ts`)
- اجتماعات بتتحول لمحضر ومهام، مساعد، واتساب رايح جاي، وحضور من أودو
- نسخة احتياطية تلقائية كل ليلة، ونسخة تتنزل على الجهاز، ورجوع أي واحدة فيهم (لصاحب مدار بس)

من غير سيرفر، البيانات محفوظة على الجهاز (IndexedDB). مع Supabase، كل الأجهزة بتتزامن والصلاحيات بتتطبق على السيرفر نفسه.

## Run
```bash
npm install
npm run dev            # local dev
npm run build          # installable PWA in dist/ (host on any static host: Netlify, Vercel, Cloudflare Pages)
npm test               # scores, shifts, merging, storage
npm run test:sql       # permissions and merging on a real Postgres (PGHOST/PGPORT/PGUSER of a throwaway server)
npm run build:preview  # single self-contained HTML in dist-preview/
```
To link a build to a Supabase project, put `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env.production.local`.

GPS, camera QR scanning, system notifications and install need HTTPS (or localhost).

## Code map
- `src/lib/types.ts` data model · `store.ts` data + actions · `access.ts` roles/visibility · `reminders.ts` reminder engine · `seed.ts` sample data
- `src/pages/*` screens · `src/components/*` shared UI
- `public/sw.js` offline cache + notification clicks · `public/manifest.webmanifest`

## Server
Run in this order: `supabase/sync.sql`, `push.sql`, `whatsapp.sql`, `odoo.sql`, `password.sql`, `backup.sql`, `files.sql`. All of them can be run again. The project's address is written once, in `push.sql`. `undo-0.14.sql` puts the 0.13 rules back.

- The app never writes to `records` directly. It calls `push_records` with each edit and the version it started from; the server checks the person's role (`private.guard`) and merges field by field (`private.merge3`, the twin of `src/lib/merge.ts`; both run `tests/merge-cases.json`). Refused edits are undone on the device.
- Deadlines: whoever may edit a task sets its date. The person doing it can only put it off (`private.guard_due`, shown by `src/lib/postpone.ts`): before it passes, with a reason, twice per task and a week at most each time. The score keeps the first date (`agreedDue`) until the reason is accepted.
- Reading is limited by the `records_read` policy: own records, the units a manager leads, or the whole company for its admin and for a viewer, who changes only their own work. `workspace_members` is not readable at all.
- First sign-in needs the invite code shown to the admin in Org → Team. `new_invite` makes a new one and cuts off the account that used the old one.
- A forgotten password: the owner makes a temporary one in Org → Team (`reset_password`, owner only). It signs the person out everywhere, and the app asks them for their own password when they sign in with it.
- `private.backup` copies the records every night into `private.backups` (14 days, then one a week up to 60 days). Only the owner can list or restore them, in Settings; a restore first copies how things are now. They live in the same database, so the app also asks the owner to download a file once a week.
- Task files live in the company's Odoo as `ir.attachment` records of the linked account; `task_files` only lists them. Its link (`file_stores`) is apart from the attendance link, so linking one never starts the other. Deleting a task leaves its files in Odoo. `madar-files` needs JWT verification off, like the others.
- Removing someone from their last company removes their sign-in. Deleting a company keeps its records marked `deleted_with`, and `restore_company` brings them back.
- Functions: `madar-assistant` verifies the JWT; `madar-push`, `madar-meetings`, `madar-whatsapp` and `madar-odoo` run with JWT verification off and check the caller themselves.
- `madar-whatsapp` needs its own cron job (every 2 minutes, body `{"tick": true}`), made from Supabase → Integrations → Cron.

## Meetings → minutes + tasks
On a computer (Chrome/Edge, 8 GB or more) `src/components/ListenCard.tsx` offers a one-time 347 MB download, after which speech is written down on the device (`src/lib/listen.ts`, `src/listen/`) and the sound isn't sent anywhere; only the text goes to `madar-meetings` for the minutes. Phones, and computers without the download, send the sound as described below. On 60 public Egyptian TV clips joined to meeting-length pieces (Casablanca set): 12.9% of letters wrong, against 18.8% for the online model. `public/sw.js` must keep the `madar-listen` cache and the `Document-Isolation-Policy` header on `listen.html` (without it the model runs on one core).

`src/pages/Meetings.tsx` records a meeting (five-minute files, `src/lib/audio.ts`), takes an uploaded recording, or pasted text. The browser's speech-to-text is not used, because it sends the talk to the browser's maker. Recordings go piece by piece to `supabase/functions/madar-meetings` (JWT verification off), which uses Cloudflare Workers AI for both the speech and the minutes; the person reviews the minutes and tasks, and they're saved with `meetingId`. The full text is saved only when the person ticks it.

Saying several tasks at once (`src/components/VoiceTasks.tsx`) uses the same function with `only=tasks`: the recording is written down, split into tasks, and reviewed before anything is saved. Neither the recording nor the words are kept. `src/lib/voice.ts` decides who each name is, and leaves the person empty when no name was said or it could be two people. Deploy the function before the site.

The same function has an inbox for outside senders such as a WhatsApp assistant (Instinct):
```
POST https://<project>.supabase.co/functions/v1/madar-meetings
x-madar-key: <MEETINGS_INBOX_KEY>
{"audio_url": "...", "from_phone": "2010...", "title": "optional", "company": "optional name"}   // or "transcript": "..."
```
It saves the meeting and tasks straight into Madar and answers `{ok, meetingId, minutes, tasks, link}` (minutes are ready to send back on WhatsApp).
With the optional secret `ANTHROPIC_API_KEY`, Claude (`claude-opus-5-6`) reads the written words instead of Cloudflare: it writes the minutes and tasks and returns the misheard words it is sure of, which `repair()` puts right in the transcript. The sound never goes to Claude. When Claude can't answer (no credit, bad key, too slow), the free models do it and the page says so. `{only: 'where'}` tells the app which one is on, for the privacy text (`src/components/TextGoes.tsx`).

Secrets: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (a Workers AI token) and `MEETINGS_INBOX_KEY`. Optional: `SPEECH_MODEL`, `MEETING_MODELS` (tried in order). The free plan allows 10,000 neurons a day (about two hours of meetings) and stops there instead of charging. Cloudflare says it doesn't train on the content or keep it after the request: https://developers.cloudflare.com/workers-ai/platform/data-usage/
