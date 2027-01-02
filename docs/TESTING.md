# الاختبارات — جيلكو المالية

## التشغيل
- `npm test` = كل `tests/*.test.mjs` بتزامن 2 (اختبارات PGlite ثقيلة؛
  التزامن الكامل قد ينفد ذاكرة الجهاز).
- `npm run test:coverage` تغطية منطق `lib/*.mjs` النقي على مجموعة مختارة.
- `npm run verify` البوابة الكاملة (أنواع + اختبارات + بناء + ميزانية حزمة).

## التصنيف
| النوع | أين | ملاحظة |
|---|---|---|
| منطق نقي (وحدة) | invoice/tax-notes/contracts/quotes/manager-dashboard/governance-c | الأقوى للسلوك؛ أضف هنا أولًا |
| قاعدة بيانات PGlite | financial-migrations وloadfix وe2e-*-fixes وwarranty/hr/project-*-migration | تطبّق الترحيلات على Postgres مضمّن |
| نصي/تصميم | *-redesign وprint-* | يحمي نصوصًا وكلاسات معتمدة؛ حدّثه مع تغيير مقصود |
| تكامل دوال | finance-otp وwhatsapp-* | بمحاكاة fetch، بلا Meta حقيقي |
| متصفح (يدوي) | tests/technician-*.cjs | يحتاج Puppeteer غير المثبّت عمدًا؛ `npm run test:browser` يشرح |
| قياس | maintenance-scale.mjs وmaintenance-concurrency.mjs | أدوات قياس لا بوابة |

ملفات القياس والمتصفح خارج `test:all` قصدًا وموثقة هنا، لا منسية.
