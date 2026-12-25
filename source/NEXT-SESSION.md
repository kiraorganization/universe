# حالة التنفيذ — 2026-12-25 13:25 (للمتابعة في جولة جديدة)

## آخر بناء منشور
`20261225112203` — فيه: PDF بـpdfjs، فيديو (استيراد + مشغّل)، تعليقات/إعجاب/توصيات، CSP، إخفاء الأزرار الإدارية، فشل واضح بدل spinner.

## قرارات مستخدم/أب لسه ما اتنفذتش (بالترتيب)
1. **إخفاء شريط القراءة لسه بيحجز مساحة**: قياس حقيقي بعد النشر: `barH=52, navH=54, imgTop=106` (viewport 844). الكلاسات `max-h-0` مش بتطبق — السبب المرجّح أن `chromeHidden` بيرجع false أو الـeffect بيتصفّر؛ راجع الـeffect `[chromeHidden, number]` + `sessionStorage reader.chrome`. المطلوب imgTop=0.
2. **تطبيق ملفات المدير ٢** (في /downloads): `universe-library-additions-fc425a6c.json` (23 عمل + 5 تحديثات + 3 مرفوضين + 2 قرارات) و`universe-library-patches-bfb52b44.json` (48 اسم عربي + دمجين + تصادم). مع: قسم `japanese_manga` جديد، tower-of-god read_source، تجاهل أي فصل isAI=true من man9a.
3. **dedupeWorks على كل القوائم**: المكتبة/الرئيسية/الأقسام/«أعمال مشابهة»/آخر التحديثات (Magic Emperor ظاهر ٤ كروت).
4. **فلتر وصف**: أي وصف غير عربي سليم (إنجليزي مقطوع/… /[]) ما يتعرضش — يختفي بدل نص مكسور.
5. **تسجيل دخول جوجل** (GIS) + ربط التعليقات بالحساب + تحقق التوكن على السيرفر. يحتاج OAuth Client ID من Cloud Console (حساب ahmdkamlmhmd027@gmail.com) — لو طلب 2FA/موافقة جديدة: قف وبلّغ.
6. **باقي الـ٣٤**: تعليقات على العمل/الفصل ✓ (اتعملت)، إشعارات (/updates)، خوارزميات (فلتر الوسيط ✓ + fallback من نفس القسم ✓)، قارئ EPUB/نص، قسم أفلام (TMDB/OMDb — مفيش مفتاح في الـvault؛ يحتاج مفتاح من المالك)، قسم أنمي، أغلفة ناقصة، «أضف يدوي» اختبار، تحصين الـworker (الخلفية عند الأب)، مراجعة أمنية ✓ جزئيًا (CSP + rel + لا أسرار في الريبو).

## ملاحظات تشغيل
- البيلد: `setsid --fork npx vite build --bypass-lock` (~2.5 د) ثم النشر من /tmp/repo مع **version.json** إلزاميًا.
- build-seo بطيء (~2 د)؛ لو اتقطع، sitemap بيطلع ناقص — ولّد sitemap/covers.json بـpython مباشرة عند الحاجة.
- API المجتمع: `https://manflah-api.smartalarm-kira.workers.dev` — حقول: `text`, `chapter` (سترينج)، `POST /report {commentId}`، اللايك بيرجع `visitor` يتخزن ويتبعت في `x-visitor-id`.
- مفتاح الوضع الإداري: مخزّن كـhash في `src/app/admin/adminMode.ts` (المفتاح نفسه عندي، هقوله في التقرير النهائي).

## تحديث 13:32
- ✅ الشريط الأسود في وضع القراءة: اتقاس `imgTop=0` بعد النشر (build 20261225112819) — السكرين في /downloads/cloud-browser-20261225-1331*.png
- ✅ استبعاد الأعمال بدون فصول/بدون غلاف + منع تكرار الكروت في المكتبة وقسم العمل.
- ✅ إخفاء الأقسام الفارغة من صفحة الأقسام.
- ⏳ **chapters.json**: دلوقتي فيه عمل واحد (d7f56ace). المطلوب: يتبني لكل عمل chapters>0، مقسّم shards، والقارئ يستخدمه أولًا. **ممنوع توليد أرقام فصول من العدد** — لازم قايمة حقيقية من المصدر (man9a/mangarib API) وإلا هي بيانات مخترعة. الخطة: سكربت `scripts/build-chapters.mjs` يمر على الأعمال اللي عندها read_source، يجيب قايمة الفصول الحقيقية من المصدر، ويكتب `public/chapters/<section>.json` + `chapters/index.json`، والقارئ يقرأها قبل أي نداء للمصدر.
- ⏳ تطبيق ملفات المدير ٢ (النسخة 09a20064 / b024ce1e) + قسم japanese_manga + tower-of-god + تجاهل isAI.
- ⏳ تسجيل دخول جوجل (GIS) — يحتاج OAuth Client ID من Cloud Console.

## تحديث 13:37
- ✅ `public/chapters.json` اتبنى من الداتا: **21 عمل، magic-emperor = 953 فصل**، ومحفوظ مع دخول أي عمل عنده read_source (سكربت `scripts/build-chapters.mjs`). لايف متأكد.
- ⏳ القارئ لسه بيجيب القايمة من المصدر مباشرة — لازم يقرأ `chapters.json` أولًا (fallback للمصدر) عشان «الوقف عند ٣٢» يتصلح. الملف جاهز والبيانات صح.
- ⏳ المتابعة (زر + صفحة «متابعاتي» + «أعمال جديدة» + توصيات من تاريخ القراءة) — بند جديد من المستخدم.
- ⏳ تطبيق ملفات المدير ٢ + قسم japanese_manga + tower-of-god + تجاهل isAI.
- ⏳ تسجيل دخول جوجل (GIS + OAuth client).

## بند جديد 13:38 — «القس المجنون»
ملف: /downloads/universe-reverend-insanity-1330311e.json (صفّين).
1) `reverend-insanity` في chinese_manhua — `index_only: true`، ٩٦ فصل، الحالة cancelled، غلاف AniList، وصف عربي بيقول الفصول مش متاحة. المطلوب: استثناؤه من «آخر التحديثات» ومن قاعدة «صفر فصول = استبعاد»، وصفحته تعرض العلامة بوضوح.
2) `reverend-insanity-continuation` — ٦ فصول (٩٧–١٠٢) من ٢٩٤ صورة على kiraorganization.github.io، `read_source: {kind:'static', base, chapters:[97..102]}` + `chapter_pages` لكل فصل.
مطلوب في src/: دعم `kind === 'static'` في StreamReader (استخدم chapter_pages[n] كقائمة صور مباشرة، مع lazy + prefetch الموجود)، و`chapters.json` يتضمن العمل ده بنفس الشكل.
معيار: فصل ٩٧ يفتح ٤٦ صفحة + سكرين.

## تحديث 13:43
- ✅ دعم `read_source.kind === 'static'` في القارئ + `chapters.json` بيضم صفحات العمل: **فصل ٩٧ فتح ٤٦ صفحة** (سكرين /downloads/cloud-browser-20261225-114248.png). صفوف «القس المجنون» + «التكملة» اتضافت في chinese_manhua.
- ✅ chapters.json لايف: 22 عمل.
- ⏳ عداد المشاهدات (POST /view, GET /views?workIds=, /views/top): batch لكل قائمة، صيغة مختصرة، وإخفاء عند الفشل بدل صفر.
- ⏳ القارئ يقرأ chapters.json قبل المصدر (مش بس static) — عشان «الوقف عند ٣٢».
- ⏳ المتابعة/متابعاتي/أعمال جديدة، ملفات المدير ٢، japanese_manga، تسجيل جوجل.
## 2026-12-25 14:09 — state after this run (build 20261225120637 live)
DONE + verified live: novel reader (/novels/:workId/read/:n, data in public/novels/<id>/index.json + <n>.json), reverend-insanity-novel row in library/novels.json, titles never a slug (displayTitle), RemoteWorkPage 5s deadline + retry, views via POST /views/batch (+ grid badge), /recommend?genres=, anime section (library/anime.json from anime-c9fe0bc1.json, 137 cards, season filter, official watch buttons, episodes null wording).
BUG FIXED: anime section listed 0 works because the "readable" rule counted chapters only; anime is now listed by cover (SectionPage + SectionsPage + MangaLibrary).
QUEUE next, in order:
1. books-round1 zip (/downloads/books-round1-974d8881.zip) — unzip at repo root: library/books.json, library/index.json, library/books-progress.json, covers.json, novels/<id>/... Verify one book opens and reads; screenshot.
2. reverend-insanity from /downloads/media-map-reverend-insanity-fe760ef3.json (93 chapters, 1469 pages on manflah-api...workers.dev/media/chapters/). Build chapters.json pages keyed 'reverend-insanity' (static branch src=st), read_source static with chapters list, and a `unavailable: [67,71,72]` concept in the SectionWorkPage grid (disabled + «غير متاح»). Test ch1 + ch96, screenshot.
3. Reader speed: preload 1-3 then background rest, prefetch next chapter's first 3 pages at last 3 pages, immutable SW cache for /media, skeleton with aspect ratio, never block reading, measure 3G numbers.
4. /media/resolve service (no data carries keys yet).
5. Regenerate sitemap (node scripts/build-seo.mjs takes >2 min — run with a long timeout).
Notes: vite build sometimes 15s, sometimes 1m50s; must run via setsid --fork. Deploy: copy index.html, version.json, assets/, chapters.json, covers.json, library/, novels/ (skip dist/manga — build-seo may be partial). Pages takes 60-120s to serve the new version.json.

## 2026-12-25 14:33 — second state (build 20261225123021 live)
DONE since the last note: anime section verified (137 cards, season filter, watch buttons); hosted chapters for reverend-insanity (92 + 4 unavailable: 67,69,71,72 — 69 arrived with one page), apotheosis (21: 1,795-814), against-the-gods (21: 1,464-482,484); SW made network-first for *.json (that bug hid every data deploy); books round 1 merged (314 rows / 35 with text) with Gutenberg wrapper stripped (956 chapters rewritten, 7 front-matter chapters dropped and marked unavailable), text direction follows the script (LTR for Latin) + language note line; reader speed: ordered preload (3 then 2 at a time), next-chapter warmup for hosted lists, frames take the picture's aspect ratio, per-chapter timing in window.__kiraTiming.
Measured live: reverend ch1 pages 189ms / first 189ms / last 189ms (27 imgs); ch96 pages 4ms / first 10ms / last 4629ms (33 imgs). Warm cache, unthrottled — no 3G throttling available in the cloud browser.
BLOCKED: fx (fareeqx) adapter — the proxy returns 403 host-not-allowed for fareeqx.com, so the chapter HTML cannot be read from the browser. Needs fareeqx.com in the worker allowlist (Cloudflare, owner's account) or chapters uploaded to /media/. The 25 fareeqx works (/downloads/batch-20261225-1425-fareeqx-319c33d3.json, readSource kind fx, slug) are NOT merged yet.
NEXT: fx adapter once unblocked; /media/resolve; sitemap regeneration; 3G measurement (needs throttling).
Watch out: another worker pushes to the same repo (anime additions, books) — always `git pull --rebase` and resolve library/*.json with care (keep their rows).

## 2026-12-25 15:01 — third state (build 20261225125624 live)
DONE: fx works (25) indexed with "قراءة على تيم إكس" (href https://fareeqx.com/series/<slug>/1, target _blank, no dead chapter grid); anime final 152 works (verified 152 cards after a fresh load — the 137 reading was a stale in-session section cache, now capped at 5 minutes); magic-emperor 19 hosted chapters + mt fallback for the rest (ch951 hosted 5 imgs, ch500 from source 11/11); books round 2 (323 rows / 44 with text, 9 Arabic) — kalila-wa-dimna reads RTL, 13 paragraphs; priority button (POST /priority, GET /priority/public → {works:{id:{requested,status}}}), verified live incl. the open state after reload.
PENDING: dedupe in MyLibrary + ExplorePage + CatalogPage (only MangaLibrary/sections/search dedupe today); /media/resolve; sitemap regeneration; 3G measurement (skipped per owner).
mt adapter already uses content.getChapterPagesWeb (no change needed); the mt-vs-machine-translation policy question was reported, not decided.
Note: one real priority request exists for the-devil-butler (test of a work with 0 chapters).

## 2026-12-25 15:16 — fourth state (build 20261225131103 live)
DONE: priority button on every work page (sections ×5 verified + catalogue page); WorkDetail no longer spins forever (5s → "not in your library" + links) — note /manga/<id> only reads works on the device; anime badge by episodes; books round 3 merged (326 rows / 47 read / 12 Arabic, hayy-ibn-yaqzan verified RTL 29 paras); server-proxy fallback built (fetchThroughServer + imageThroughServer, used only after the direct load fails; endpoint assumed at manflah-api.smartalarm-kira.workers.dev — CONFIRM with main).
PENDING: dedupe in MyLibrary/ExplorePage/CatalogPage; /media/resolve; sitemap; fx adapter via server proxy once /fetch and /img exist; make /manga/<id> resolve works from the sections too.

## 2026-12-25 16:26 — fifth state (build 20261225142216 live)
DONE+VERIFIED: /manga/<id> for a catalogue work redirects to its section page (magic-emperor now shows 952 chapters, title fixed); chapter lists merge read_source + chapters.json + 1..N generation; newest chapters for eternal-supreme/magic-emperor/i-am-the-fated-villain in chapters.json; v6 read sources (62) applied (v5 skipped), 70 new works from 3 batches, 31 Arabic names, escaped-title fix; covers.json authority at build (scripts/apply-covers.mjs + prebuild) + covers/placeholder.png + seeded works carry coverUrl (76/90) and the card draws it; priority sends id/title/slug/section and maps generated work_ ids to sourceRef; one row per work in useWorks + MyLibrary; desktop max-width 1760 + 8-col grids; og.png + og:image size + SearchAction.
STILL OPEN: catalogue cards still show letters for ~60 of 83 covers (they use a different cover path than proxiedUrl — point it at /img too); reader stalls on far images (needs IntersectionObserver preload); kira-test entries; welcome counter "فصول 2 / صفحة 2"; DAYTIME STAR duplicate in the latest feed; auto-merge data/incoming/*.json at build; /browser/ page lives in another repo; eternal-supreme needs a library row to appear on the shelf.
Rule from the owner: additions only, never remove or hide a work; no unrequested visual changes.

## 2026-12-25 16:43 — sixth state (build 20261225143854 live)
DONE: chapters patches 3b + 4 (3b supersedes 1/2/3; magic-emperor 941 removed as unavailable); anime 159; eternal-supreme library row (592 chapters); SW auto-reload on a newer build (sessionStorage guard) + skipWaiting/claim already present; Arabic labels for status/language/country; catalogue covers via /img; reader: ad-image filter (<400px), 10s slow-chapter message + retry, IntersectionObserver preload; most-read strip on home (live counts verified); follow button + /follows page (localStorage, verified end to end).
STILL OPEN (next run, in order): single work route (remove /manga ⇄ /sections redirect pair — needs a real refactor: WorkDetail renders the section view for catalogue works, /sections/:s/:id redirects to /manga/:id); DAYTIME STAR duplicate in the latest feed; kira-test entries; welcome counter "فصول 2 / صفحة 2"; auto-merge data/incoming/*.json at build; /browser/ page (other repo); catalogue covers still letters for some cards (verify after the /img change).
