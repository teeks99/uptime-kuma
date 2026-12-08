import { expect, test } from "../fixtures";
import { login, restoreSqliteSnapshot, screenshot } from "../util-test";

test.describe("TCP Port monitor IP family", () => {
    test.beforeEach(async ({ page }) => {
        await restoreSqliteSnapshot(page);
    });

    test("the IP family of a TCP port monitor is saved", async ({ page }, testInfo) => {
        await page.goto("./add");
        await login(page);
        await page.getByTestId("monitor-type-select").selectOption("port");

        const ipFamily = page.getByLabel("IP Family");
        const happyEyeballs = page.getByText("Uses the Happy Eyeballs algorithm for determining the IP family.");
        await expect(ipFamily.locator("option:checked")).toHaveText("Auto Select");
        await expect(happyEyeballs).toBeVisible();
        await expect(page.getByText("The IP version to ping over")).toBeHidden();

        // The test server itself listens on localhost:3001, over IPv4
        await page.getByTestId("friendly-name-input").fill("TCP over IPv4");
        await page.getByTestId("hostname-input").fill("localhost");
        await page.getByLabel("Port").fill("3001");
        await ipFamily.selectOption("ipv4");
        await expect(happyEyeballs).toBeHidden();

        // Let the domain expiry check answer before the form goes away: a late answer throws in the page
        await expect(page.getByText(/is not a candidate for domain expiry monitoring/)).toBeVisible();

        await screenshot(testInfo, page);
        await page.getByTestId("save-button").click();
        await page.waitForURL("/dashboard/*");

        await page.getByRole("link", { name: "Edit" }).click();
        await page.waitForURL("/edit/*");
        await expect(ipFamily).toHaveValue("ipv4");
        await screenshot(testInfo, page);
    });
});
