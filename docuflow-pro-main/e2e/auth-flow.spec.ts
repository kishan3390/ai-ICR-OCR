import { test, expect } from "@playwright/test";

test.describe("Booking Approval Hub", () => {
  test("sales login lands on CRM", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill("sales@demo.local");
    await page.getByLabel("Password").fill("demo1234");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/crm/);
    await expect(page.getByText("CRM", { exact: false }).first()).toBeVisible();
  });

  test("ops login lands on validation queue", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill("ops@demo.local");
    await page.getByLabel("Password").fill("demo1234");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/queue/);
    await expect(page.getByRole("button", { name: /Work queue \(fail \+ exception\)/i })).toBeVisible();
  });

  test("dashboard shows stats after login", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill("sales@demo.local");
    await page.getByLabel("Password").fill("demo1234");
    await page.getByRole("button", { name: /sign in/i }).click();
    await page.goto("/dashboard");
    await expect(page.getByText("Validation pass", { exact: false })).toBeVisible();
  });

  test("booking detail shows pipeline heading", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill("sales@demo.local");
    await page.getByLabel("Password").fill("demo1234");
    await page.getByRole("button", { name: /sign in/i }).click();
    await page.goto("/crm");
    const open = page.getByRole("link", { name: /^Open$/i }).first();
    await open.click();
    await expect(page.getByText("Pipeline (7 steps)", { exact: false })).toBeVisible();
  });
});
