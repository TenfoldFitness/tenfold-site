# Connect a Renpho scale to Plate Count (iPhone)

Renpho app -> Apple Health -> iPhone Shortcut -> Supabase (`plate_scale`) -> Progress tab.
Only the coach login sees this for now (`canUseScale` in `js/app.js`).

## 1. Database (once)
Supabase, project `aeoqczhdhzlggivkgaob` > SQL Editor: run all of `scale-setup.sql`. Then publish the site files.

## 2. Renpho to Apple Health
Health app > your picture > Apps > Renpho Health > turn on all categories.
Weigh in, open Renpho, then check that today's Weight and Body Fat Percentage show in the Health app.

## 3. Make the key
Plate Count > Progress > Your scale > Connect my scale > Make my key. Keep that sheet open to copy from.
The key is private: don't share the finished Shortcut with anyone.

## 4. Build the Shortcut
Shortcuts app > + > name it "Scale to Tenfold". Add these actions in order:
1. **Find Health Samples**: Type is Weight, Start Date is today. Sort by Start Date, Latest First. Limit 1.
2. **Find Health Samples**: Type is Body Fat Percentage, Start Date is today. Same sort and limit.
3. **Format Date**: Current Date, Date Format Custom, `yyyy-MM-dd`.
4. **Get Contents of URL**: paste the URL. Method POST. Headers: `apikey` = the apikey value. Request Body JSON, all Text fields:
   - `k` = your scale key
   - `weight` = the Health Samples from action 1
   - `body_fat` = the Health Samples from action 2
   - `day` = the Formatted Date
5. **Show Notification**: Contents of URL.

If your Health app shows kilograms, type ` kg` after the weight variable.
Tap play once and allow access to Health and the website. It should say "Sent to Tenfold: ...".

## 5. Make it automatic
Shortcuts > Automation > + > App > Renpho Health > **Is Closed** > Run Immediately > choose "Scale to Tenfold".
From then on: step on the scale, open Renpho so it syncs, close it.
