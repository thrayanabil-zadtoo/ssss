# دليل نشر برنامج «تحويلات» على Firebase عبر GitHub

النطاق المستهدف: **https://s.zadtoo.com**

## 1) الملفات المضافة للنشر
- `.github/workflows/firebase-hosting-merge.yml` — النشر التلقائي على Firebase Hosting عند الدفع إلى فرع `main` (بنفس مسمى `Deploy to Firebase Hosting on merge`).
- `.github/workflows/firebase-hosting-pull-request.yml` — إنشاء رابط معاينة تلقائي لطلبات السحب (Pull Requests).
- `firebase.json` و `.firebaserc` — إعدادات Firebase Hosting لمجلد البناء `dist` وتوجيه SPA.
- `apphosting.yaml` و `Dockerfile` و `.dockerignore` — إعدادات تشغيل الخادم الخلفي (`server.ts` + SQLite) على **Firebase App Hosting** أو **Cloud Run**.

---

## 2) إعداد GitHub Secrets المطلوبة
من داخل مستودع GitHub افتح:
**Settings → Secrets and variables → Actions → New repository secret** وأضف:

1. `FIREBASE_PROJECT_ID`  
   معرّف مشروعك في Firebase (مثال: `tahweelat-zadtoo`).
2. `FIREBASE_SERVICE_ACCOUNT`  
   محتوى JSON لحساب الخدمة (Service Account) الخاص بالنشر من Firebase Console  
   (**Project Settings → Service accounts → Generate new private key** أو عبر `firebase init hosting:github`).

*(كما يُفضّل تعديل `.firebaserc` ووضع معرّف مشروعك مكان `your-firebase-project-id`.)*

---

## 3) تنبيه مهم بخصوص الخادم الخلفي وقاعدة البيانات (`server.ts`)
هذا التطبيق متكامل (Full-Stack):
- الواجهة الأمامية (React) تُبنى داخل `dist/` وتعمل على **Firebase Hosting**.
- المصادقة، الصلاحيات، الحسابات المحاسبية، وقاعدة البيانات (SQLite) تعمل على خادم Express في `server.ts`.

لتشغيل الموقع بالكامل على `https://s.zadtoo.com` لديك أحد مسارين:

### الخيار أ (الأسهل على Firebase): **Firebase App Hosting**
1. من Firebase Console اختر **Build → App Hosting** واربط مستودع GitHub على فرع `main`.
2. سيستخدم Firebase ملف `apphosting.yaml` لتشغيل الواجهة والخادم معاً.
3. أضف الدومين المخصص `s.zadtoo.com` من إعدادات App Hosting.

### الخيار ب: **Firebase Hosting + Cloud Run (عبر `Dockerfile`)**
1. انشر الخادم على Cloud Run باستخدام `Dockerfile` المرفق، واحفظ رابط الخدمة (مثلاً `https://tahweelat-api-xxxx.run.app`).
2. إما أن تضيف متغير مستودع GitHub (Repository Variable):  
   `VITE_API_BASE_URL = https://tahweelat-api-xxxx.run.app`  
   أو تضيف قاعدة Rewrite لـ `/api/**` داخل `firebase.json`:
   ```json
   {
     "source": "/api/**",
     "run": {
       "serviceId": "tahweelat-api",
       "region": "europe-west1"
     }
   }
   ```
   *(ضعها قبل قاعدة `"**": "/index.html"` داخل `rewrites`.)*

---

## 4) ربط الدومين `https://s.zadtoo.com`
1. من **Firebase Console → Hosting → Add custom domain** أدخل `s.zadtoo.com`.
2. أضف سجلات DNS المطلوبة (A / TXT) لدى مزود النطاق الخاص بـ `zadtoo.com`.
3. تأكد من ضبط متغيرات البيئة التالية على الخادم:
   - `APP_URL=https://s.zadtoo.com`
   - `ALLOWED_ORIGINS=https://s.zadtoo.com`
   - `ADMIN_USERNAME=zadtoo`
   - `ADMIN_PASSWORD=...` (أو اتركه فارغاً لإعداده من شاشة التشغيل الأولى)
