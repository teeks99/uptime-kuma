const { describe, test, mock } = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const { ping, resolveForIpFamily, PingMonitorType } = require("../../server/monitor-types/ping");
const { UP } = require("../../src/util");

// Real pings to the loopback address: one packet, 2 s deadline, 1 s per-packet timeout
const PING_ARGS = [1, "", true, 56, 2, 1];

const HAS_IPV6_LOOPBACK = Object.values(os.networkInterfaces())
    .flat()
    .some((iface) => iface.internal && iface.family === "IPv6" && iface.address === "::1");

// The ping library runs macOS ping6 with "-t <deadline>", but ping6 has no timeout option
// and its -t is an unrelated flag, so the command breaks
const SKIP_IPV6_PING = process.platform === "darwin" ? "macOS ping6 has no timeout option" : !HAS_IPV6_LOOPBACK;

/**
 * A DNS lookup stub that records how it was called
 * @param {string} address Address the stub resolves to
 * @returns {Function} Lookup function with the signature of dns.promises.lookup
 */
function lookupReturning(address) {
    return mock.fn(async (_host, options) => ({ address, family: options.family }));
}

describe("resolveForIpFamily()", () => {
    test("resolveForIpFamily() asks DNS for an IPv4 address when the IP family is IPv4", async () => {
        const lookup = lookupReturning("192.0.2.10");

        assert.strictEqual(await resolveForIpFamily("example.com", "ipv4", lookup), "192.0.2.10");
        assert.strictEqual(lookup.mock.callCount(), 1);
        assert.deepStrictEqual(lookup.mock.calls[0].arguments, ["example.com", { family: 4 }]);
    });

    test("resolveForIpFamily() asks DNS for an IPv6 address when the IP family is IPv6", async () => {
        const lookup = lookupReturning("2001:db8::10");

        assert.strictEqual(await resolveForIpFamily("example.com", "ipv6", lookup), "2001:db8::10");
        assert.deepStrictEqual(lookup.mock.calls[0].arguments, ["example.com", { family: 6 }]);
    });

    test("resolveForIpFamily() looks up IDN hostnames as Punycode", async () => {
        const lookup = lookupReturning("192.0.2.10");

        await resolveForIpFamily("münchen.de", "ipv4", lookup);
        assert.deepStrictEqual(lookup.mock.calls[0].arguments, ["xn--mnchen-3ya.de", { family: 4 }]);
    });

    test("resolveForIpFamily() keeps an IP literal of the chosen family without a DNS lookup", async () => {
        const lookup = lookupReturning("192.0.2.99");

        assert.strictEqual(await resolveForIpFamily("192.0.2.1", "ipv4", lookup), "192.0.2.1");
        assert.strictEqual(await resolveForIpFamily("2001:db8::1", "ipv6", lookup), "2001:db8::1");
        assert.strictEqual(await resolveForIpFamily("[2001:db8::1]", "ipv6", lookup), "2001:db8::1");
        assert.strictEqual(lookup.mock.callCount(), 0);
    });

    test("resolveForIpFamily() rejects an IPv4 literal when the IP family is IPv6", async () => {
        await assert.rejects(resolveForIpFamily("192.0.2.1", "ipv6", lookupReturning("2001:db8::1")), {
            message: "192.0.2.1 is an IPv4 address, but the IP family is set to IPv6",
        });
    });

    test("resolveForIpFamily() rejects an IPv6 literal when the IP family is IPv4", async () => {
        await assert.rejects(resolveForIpFamily("[2001:db8::1]", "ipv4", lookupReturning("192.0.2.1")), {
            message: "2001:db8::1 is an IPv6 address, but the IP family is set to IPv4",
        });
    });

    test("resolveForIpFamily() names the host and IP family when DNS has no answer", async () => {
        const lookup = mock.fn(async () => {
            throw new Error("getaddrinfo ENOTFOUND ipv4-only.example");
        });

        await assert.rejects(resolveForIpFamily("ipv4-only.example", "ipv6", lookup), {
            message: "Cannot resolve ipv4-only.example to an IPv6 address: getaddrinfo ENOTFOUND ipv4-only.example",
        });
    });

    test("resolveForIpFamily() resolves localhost to the IPv4 loopback with the system resolver", async () => {
        assert.strictEqual(await resolveForIpFamily("localhost", "ipv4"), "127.0.0.1");
    });
});

describe("ping() with an IP family", () => {
    test("ping() reaches the IPv4 loopback when the IP family is IPv4", async () => {
        const time = await ping("127.0.0.1", ...PING_ARGS, "ipv4");
        assert.strictEqual(typeof time, "number");
    });

    test("ping() pings a hostname over IPv4 when the IP family is IPv4", async () => {
        const time = await ping("localhost", ...PING_ARGS, "ipv4");
        assert.strictEqual(typeof time, "number");
    });

    test("ping() reaches the IPv6 loopback when the IP family is IPv6", { skip: SKIP_IPV6_PING }, async () => {
        const time = await ping("::1", ...PING_ARGS, "ipv6");
        assert.strictEqual(typeof time, "number");
    });

    test("ping() fails without falling back when the target has no address of the IP family", async () => {
        await assert.rejects(ping("127.0.0.1", ...PING_ARGS, "ipv6"), {
            message: "127.0.0.1 is an IPv4 address, but the IP family is set to IPv6",
        });
        await assert.rejects(ping("invalid-domain.test", ...PING_ARGS, "ipv4"), (err) => {
            assert.match(err.message, /^Cannot resolve invalid-domain\.test to an IPv4 address: /);
            return true;
        });
    });
});

describe("Monitor Type: ping with an IP family", () => {
    /**
     * A ping monitor, as the database hands it to check()
     * @param {object} overrides Monitor fields to set
     * @returns {object} Monitor
     */
    function pingMonitor(overrides) {
        return {
            hostname: "127.0.0.1",
            ping_count: 1,
            ping_numeric: true,
            packetSize: 56,
            timeout: 2,
            ping_per_request_timeout: 1,
            ipFamily: null,
            ...overrides,
        };
    }

    test("check() is UP when the host answers over the chosen IP family", async () => {
        const heartbeat = {};
        await new PingMonitorType().check(pingMonitor({ hostname: "localhost", ipFamily: "ipv4" }), heartbeat);

        assert.strictEqual(heartbeat.status, UP);
        assert.strictEqual(typeof heartbeat.ping, "number");
    });

    test("check() passes the monitor's IP family on to ping", async () => {
        await assert.rejects(new PingMonitorType().check(pingMonitor({ ipFamily: "ipv6" }), {}), {
            message: "127.0.0.1 is an IPv4 address, but the IP family is set to IPv6",
        });
    });
});
