// Local navigation acceptance; synthetic job only.
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const fs=require('node:fs/promises'),path=require('node:path');
(async()=>{
 const dir=path.resolve('tmp/navigation-acceptance');await fs.mkdir(dir,{recursive:true});
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({viewport:{width:1600,height:1000}});
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 try{
  await page.goto('http://127.0.0.1:18790');
  await page.getByLabel('Email address',{exact:true}).fill('preview@example.test');
  await page.getByLabel('Password',{exact:true}).fill('test');
  await page.getByRole('button',{name:'Sign in to workspace',exact:true}).click();
  const sidebar=page.getByLabel('Workspace navigation',{exact:true});
  const checkMarker=async()=>expect.poll(()=>sidebar.evaluate(el=>{
    const marker=el.querySelector('.nav-marker').getBoundingClientRect();
    const button=el.querySelector('[aria-current="page"]').getBoundingClientRect();
    return Math.max(Math.abs(marker.left-button.left),Math.abs(marker.y+marker.height/2-button.y-button.height/2));
  })).toBeLessThan(4);
  await sidebar.getByRole('button',{name:'Barcode Pick',exact:true}).click();
  const job=page.getByLabel('Job ID (if missing from request)',{exact:true});
  await job.fill('NAV-CHECK');
  await sidebar.getByRole('button',{name:'Barcode Pick',exact:true}).click();
  await expect(job).toHaveValue('NAV-CHECK');
  await sidebar.getByRole('button',{name:'Operations board',exact:true}).click();
  await expect(sidebar.locator('[aria-current="page"]')).toHaveText('Operations board');
  await checkMarker();
  await sidebar.getByRole('button',{name:'Barcode Pick',exact:true}).click();
  await expect(job).toHaveValue('NAV-CHECK');
  await expect(sidebar.locator('[aria-current="page"]')).toHaveText('Barcode Pick');
  await sidebar.getByRole('button',{name:'Barcode Pick',exact:true}).hover();
  await checkMarker();
  await expect(sidebar.locator('[aria-current="page"]')).toHaveCSS('--reflection-x',/\d+.*%/);
  await page.screenshot({path:path.join(dir,'desktop.png')});
  await page.setViewportSize({width:390,height:844});
  await expect(sidebar).toBeHidden();
  await page.getByRole('button',{name:'Open navigation',exact:true}).click();
  await expect(sidebar).toBeVisible();
  await expect(sidebar.getByRole('button',{name:'User management',exact:true})).toBeVisible();
  await page.screenshot({path:path.join(dir,'mobile-menu.png')});
  await page.keyboard.press('Escape');
  await expect(sidebar).toBeHidden();
  await expect(page.getByRole('button',{name:'Open navigation',exact:true})).toBeFocused();
  await page.getByRole('button',{name:'Open navigation',exact:true}).click();
  await sidebar.getByRole('button',{name:'Barcode Pick',exact:true}).click();
  await expect(sidebar).toBeHidden();await expect(job).toHaveValue('NAV-CHECK');
  await expect(page.getByRole('button',{name:'Open navigation',exact:true})).toHaveAttribute('aria-expanded','false');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.getByRole('button',{name:'Open navigation',exact:true}).click();
  await expect(sidebar).toHaveCSS('animation-name','none');
  await expect(sidebar.locator('[aria-current="page"]')).toHaveCSS('animation-name','none');
  await expect(sidebar.locator('[aria-current="page"]')).toHaveCSS('transition-duration','0s');
  await page.keyboard.press('Escape');
  await page.screenshot({path:path.join(dir,'mobile-page.png')});
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
  expect(overflow).toBe(false);expect(errors).toEqual([]);
  console.log('PASS: navigation retains current work, reflects the active page, and supports mobile open/close, selection and Escape.');
 }catch(error){await page.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{});throw error;}
 finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
