import { expect, test } from "../fixtures";
import { login, restoreSqliteSnapshot, screenshot } from "../util-test";

test.describe("Ping monitor IP family", () => {
    test.beforeEach(async ({ page }) => {
        await restoreSqliteSnapshot(page);
    });

    test("the IP family of a ping monitor is saved and can be changed", async ({ page }, testInfo) => {
        await page.goto("./add");
        await login(page);
        await page.getByTestId("monitor-type-select").selectOption("ping");

        const ipFamily = page.getByLabel("IP Family");
        await expect(ipFamily).toBeVisible();
        await expect(ipFamily.locator("option:checked")).toHaveText("Auto Select");
        await expect(page.getByText("The IP version to ping over, like ping -4 or ping -6.")).toBeVisible();

        await page.getByTestId("friendly-name-input").fill("Ping over IPv4");
        await page.getByTestId("hostname-input").fill("localhost");
        await ipFamily.selectOption("ipv4");

        // Let the domain expiry check answer before the form goes away: a late answer throws in the page
        await expect(page.getByText(/is not a candidate for domain expiry monitoring/)).toBeVisible();

        await screenshot(testInfo, page);
        await page.getByTestId("save-button").click();
        await page.waitForURL("/dashboard/*");

        await page.getByRole("link", { name: "Edit" }).click();
        await page.waitForURL("/edit/*");
        await expect(ipFamily).toHaveValue("ipv4");

        // Both settings reach localhost, so the monitor stays UP while it is edited
        await ipFamily.selectOption({ label: "Auto Select" });
        await page.getByTestId("save-button").click();
        await expect(page.locator(".Vue-Toastification__toast", { hasText: "Saved" })).toBeVisible();

        await page.reload();
        await expect(ipFamily.locator("option:checked")).toHaveText("Auto Select");
        await screenshot(testInfo, page);
    });

    test("the ping IP family field only shows for ping monitors", async ({ page }) => {
        await page.goto("./add");
        await login(page);

        await page.getByTestId("monitor-type-select").selectOption("ping");
        await expect(page.getByText("The IP version to ping over, like ping -4 or ping -6.")).toBeVisible();

        await page.getByTestId("monitor-type-select").selectOption("port");
        await expect(page.getByLabel("IP Family")).toBeHidden();
    });
});
