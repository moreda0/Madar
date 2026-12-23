# مدار (Madar)

إدارة المهام والحضور لكل شركاتك في مكان واحد. تطبيق ويب يتثبت على اللابتوب والموبايل (PWA)، عربي من اليمين للشمال.

## اللي فيه
- شركات متعددة + شاشة "اليوم" موحدة وفلتر لكل شركة بلونها
- هيكل تنظيمي: شركة ← قطاعات ← إدارات ← فرق، ومدير لكل وحدة
- صلاحيات: مدير عام / مدير / موظف (الشخص ممكن يبقى في أكتر من شركة بصلاحيات مختلفة)
- مهام: قائمة، كانبان بالسحب، تقويم شهري، مهام فرعية، تعليقات، أولوية، ميعاد وتذكير
- تنبيهات داخل التطبيق + إشعارات الجهاز: تكليف، تعليق، تغيير حالة، تذكير قبل الميعاد، تأخير
- حضور وانصراف بالموقع (GPS + نطاق حول المقر) أو بكود QR / كود يدوي (السيرفر بيراجع الكود)، مربوط بخطة مهام اليوم، ولوحة حضور الفريق للمديرين
- إجازات بطلب وموافقة، تقييم شهري وسنوي وترقيات، ومؤشرات متدرجة بتتحسب بعد اعتماد المدير
- اجتماعات بتتحول لمحضر ومهام، مساعد، واتساب رايح جاي، وحضور من أودو
- نسخة احتياطية كاملة ورجوعها (لصاحب مدار بس)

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
Run in this order: `supabase/sync.sql`, `push.sql`, `whatsapp.sql`, `odoo.sql`. All of them can be run again. The project's address is written once, in `push.sql`. `undo-0.14.sql` puts the 0.13 rules back.

- The app never writes to `records` directly. It calls `push_records` with each edit and the version it started from; the server checks the person's role (`private.guard`) and merges field by field (`private.merge3`, the twin of `src/lib/merge.ts`; both run `tests/merge-cases.json`). Refused edits are undone on the device.
- Reading is limited by the `records_read` policy: own records, the units a manager leads, or the whole company for its admin. `workspace_members` is not readable at all.
- First sign-in needs the invite code shown to the admin in Org → Team. `new_invite` makes a new one and cuts off the account that used the old one.
- Removing someone from their last company removes their sign-in. Deleting a company keeps its records marked `deleted_with`, and `restore_company` brings them back.
- Functions: `madar-assistant` verifies the JWT; `madar-push`, `madar-meetings`, `madar-whatsapp` and `madar-odoo` run with JWT verification off and check the caller themselves.
- `madar-whatsapp` needs its own cron job (every 2 minutes, body `{"tick": true}`), made from Supabase → Integrations → Cron.

## Meetings → minutes + tasks
`src/pages/Meetings.tsx` records a meeting in the browser (live speech-to-text in Chrome, raw audio as backup), takes an uploaded recording, or pasted text, and sends it to `supabase/functions/madar-meetings` (JWT verification off). Gemini (Google's free plan; it listens to recordings itself) writes the minutes and proposes tasks; the person reviews them and they're saved with `meetingId`.

The same function has an inbox for outside senders such as a WhatsApp assistant (Instinct):
```
POST https://<project>.supabase.co/functions/v1/madar-meetings
x-madar-key: <MEETINGS_INBOX_KEY>
{"audio_url": "...", "from_phone": "2010...", "title": "optional", "company": "optional name"}   // or "transcript": "..."
```
It saves the meeting and tasks straight into Madar and answers `{ok, meetingId, minutes, tasks, link}` (minutes are ready to send back on WhatsApp).
Secrets: `GEMINI_API_KEY` (free, from Google AI Studio; `GEMINI_MODELS` overrides the models, tried in order) and `MEETINGS_INBOX_KEY`. On the free plan Google may use the content to improve its products. Without a Gemini key: `ANTHROPIC_API_KEY`, and for audio `TRANSCRIBE_API_KEY` (OpenAI-compatible speech-to-text, Groq `whisper-large-v3` by default; override with `TRANSCRIBE_URL` / `TRANSCRIBE_MODEL`).
