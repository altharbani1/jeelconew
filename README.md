# جيلكو المالية | JEELCO Finance

النظام المالي المستقل لشركة الجيل الحديث للأمن والسلامة (جيلكو للمصاعد):
عروض أسعار وفواتير وسندات قبض وصرف وعقود ومشاريع ومشتريات ومخزون وموارد
بشرية وصيانة وعقود باطن ولوحة مدير، بواجهة عربية RTL وطباعة A4 معتمدة.

- الإنتاج: `jeelconew.netlify.app` (نشر تلقائي من فرع `main` على Netlify،
  والبوابة الموحدة على `/portal/`).
- التقنية: React 19 + TypeScript (strict) + Vite 6 + Tailwind 3 + Supabase
  (Postgres + Auth + Realtime) + دوال Netlify (OTP واتساب وإرسال المستندات).
- Node ‏22 (انظر `.nvmrc` و`engines`).

## التشغيل المحلي

```bash
npm ci
npm run dev        # http://localhost:3000
```

## التحقق قبل أي دفع

```bash
npm run verify     # typecheck (strict) + كل الاختبارات + بناء + ميزانية حزمة
```

`npm test` يشغّل كل `tests/*.test.mjs` (تزامن 2؛ اختبارات PGlite ثقيلة).
التفاصيل وتصنيف الاختبارات في [docs/TESTING.md](docs/TESTING.md).
CI على GitHub Actions يشغّل البوابة نفسها على كل دفع وطلب دمج، وأمر بناء
Netlify هو `npm run verify` فلا يُنشر بناء كاسر.

## متغيرات البيئة (الأسماء فقط — القيم في Netlify/Supabase لا في المستودع)

واجهة (Vite): `VITE_SUPABASE_URL`، `VITE_SUPABASE_PUBLISHABLE_KEY`،
`VITE_ERROR_REPORT_URL` (اختياري: وجهة تقارير أخطاء الواجهة)،
`GEMINI_API_KEY` لدالة Netlify الخادمية `gemini-spec` فقط (لا يصل للمتصفح).

دوال Netlify: `SUPABASE_URL`، `SUPABASE_SERVICE_ROLE_KEY`،
`WHATSAPP_ACCESS_TOKEN`، `WHATSAPP_PHONE_NUMBER_ID`،
`WHATSAPP_GRAPH_VERSION`، `WHATSAPP_DOCUMENT_TEMPLATE`، `OTP_HASH_SECRET`.

## البنية باختصار

- `App.tsx` يفعّل سياقات البيانات عند فتح القسم الذي يحتاجها فقط
  (`lib/viewData.mjs`)؛ لا تحميل لكل المجموعات عند الدخول.
- `contexts/` سياق لكل مجال، و`lib/useCloudSync.ts` المزامنة السحابية
  (تحميل مرقّم keyset، قفل تفاؤلي، كاش محلي مقيّد بالشركة والمستخدم وبسقف حجم).
- `lib/*.mjs` منطق نقي قابل لاختبار الوحدة (حسابات فواتير وعقود وعروض
  وإشعارات ضريبية ولوحة مدير وترقيم وسياسة كاش).
- `supabase/migrations/` ترحيلات قاعدة البيانات؛ لا تُطبّق يدويًا من هنا.
- `components/ui.tsx` مكوّنات مشتركة (نافذة وحقل وأزرار وشارة)،
  ورموز الهوية `brand-*` في `tailwind.config.cjs`.

## التشغيل والحوادث

[docs/RUNBOOK.md](docs/RUNBOOK.md) — فشل نشر/OTP/واتساب والتراجع والمراقبة.
سجل التغييرات في [CHANGELOG.md](CHANGELOG.md).

## الحوكمة والأمان (مسارات التدقيق)

ترتيب تطبيق الترحيلات والنشر الآمن وجرد الأسرار وسياسة النسخ والاحتفاظ في
[docs/GOVERNANCE_TRACK_B.md](docs/GOVERNANCE_TRACK_B.md)، وقواعد الأعمال في
[docs/GOVERNANCE_RULES.md](docs/GOVERNANCE_RULES.md). مخطط قاعدة البيانات
مصدره `supabase/migrations/` فقط؛ ملفات SQL القديمة مؤرشفة في
`supabase/archive/` ولا تُنفذ. `npm run test:gov-b` لاختبارات حوكمة المسار ب
و`npm run test:governance` لاختبارات المسار أ.
