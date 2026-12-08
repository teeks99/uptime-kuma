const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const os = require("node:os");
const { TCPMonitorType } = require("../../../server/monitor-types/tcp");
const { UP, PENDING } = require("../../../src/util");

const HAS_IPV6_LOOPBACK = Object.values(os.networkInterfaces())
    .flat()
    .some((iface) => iface.internal && iface.family === "IPv6" && iface.address === "::1");

/**
 * Start a TCP server on a free port of one loopback address
 * @param {string} host Address to listen on, 127.0.0.1 or ::1
 * @returns {Promise<net.Server>} Listening server
 */
function listenOn(host) {
    return new Promise((resolve, reject) => {
        const server = net.createServer((socket) => socket.destroy());
        server.once("error", reject);
        server.listen(0, host, () => resolve(server));
    });
}

/**
 * Run check() of the TCP Port monitor
 * @param {object} fields Monitor fields
 * @returns {Promise<object>} Heartbeat
 */
async function check(fields) {
    const heartbeat = { msg: "", status: PENDING };
    await new TCPMonitorType().check({ ipFamily: null, ...fields }, heartbeat, {});
    return heartbeat;
}

describe("TCP Port monitor with an IP family", () => {
    test("check() connects over IPv4 when the IP family is IPv4", async () => {
        const server = await listenOn("127.0.0.1");
        try {
            const heartbeat = await check({ hostname: "localhost", port: server.address().port, ipFamily: "ipv4" });
            assert.strictEqual(heartbeat.status, UP);
        } finally {
            server.close();
        }
    });

    test("check() still lets Happy Eyeballs choose when the IP family is Auto Select", async () => {
        const server = await listenOn("127.0.0.1");
        try {
            const heartbeat = await check({ hostname: "localhost", port: server.address().port });
            assert.strictEqual(heartbeat.status, UP);
        } finally {
            server.close();
        }
    });

    test("check() does not fall back to IPv4 when the IP family is IPv6", async () => {
        // Only IPv4 listens: depending on the machine, localhost has no IPv6 address or ::1 refuses
        const server = await listenOn("127.0.0.1");
        try {
            await assert.rejects(check({ hostname: "localhost", port: server.address().port, ipFamily: "ipv6" }), {
                message: /^(Connection failed|Cannot resolve localhost to an IPv6 address: .*)$/,
            });
        } finally {
            server.close();
        }
    });

    test("check() refuses an IP address of the other IP version", async () => {
        await assert.rejects(check({ hostname: "127.0.0.1", port: 80, ipFamily: "ipv6" }), {
            message: "127.0.0.1 is an IPv4 address, but the IP family is set to IPv6",
        });
        await assert.rejects(check({ hostname: "[::1]", port: 80, ipFamily: "ipv4" }), {
            message: "::1 is an IPv6 address, but the IP family is set to IPv4",
        });
    });

    test("check() connects over IPv6 when the IP family is IPv6", { skip: !HAS_IPV6_LOOPBACK }, async () => {
        const server = await listenOn("::1");
        try {
            const heartbeat = await check({ hostname: "[::1]", port: server.address().port, ipFamily: "ipv6" });
            assert.strictEqual(heartbeat.status, UP);
        } finally {
            server.close();
        }
    });
});
