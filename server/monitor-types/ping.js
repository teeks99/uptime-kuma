const dns = require("node:dns");
const net = require("node:net");
const { MonitorType } = require("./monitor-type");
const {
    log,
    UP,
    PING_PACKET_SIZE_DEFAULT,
    PING_GLOBAL_TIMEOUT_DEFAULT,
    PING_COUNT_DEFAULT,
    PING_PER_REQUEST_TIMEOUT_DEFAULT,
} = require("../../src/util");
const pingLib = require("../modules/ping");

/**
 * Ping the specified machine
 * @param {string} destAddr Hostname / IP address of machine to ping
 * @param {number} count Number of packets to send before stopping
 * @param {string} sourceAddr Source address for sending/receiving echo requests
 * @param {boolean} numeric If true, IP addresses will be output instead of symbolic hostnames
 * @param {number} size Size (in bytes) of echo request to send
 * @param {number} deadline Maximum time in seconds before ping stops, regardless of packets sent
 * @param {number} timeout Maximum time in seconds to wait for each response
 * @param {?string} ipFamily "ipv4" or "ipv6" to only ping over that IP version (like `ping -4` / `ping -6`),
 * or null to let ping choose
 * @returns {Promise<number>} Time for ping in ms rounded to nearest integer
 */
async function ping(
    destAddr,
    count = PING_COUNT_DEFAULT,
    sourceAddr = "",
    numeric = true,
    size = PING_PACKET_SIZE_DEFAULT,
    deadline = PING_GLOBAL_TIMEOUT_DEFAULT,
    timeout = PING_PER_REQUEST_TIMEOUT_DEFAULT,
    ipFamily = null
) {
    if (ipFamily === "ipv4" || ipFamily === "ipv6") {
        // A pinned IP version never falls back to the other one
        const address = await resolveForIpFamily(destAddr, ipFamily);
        return await pingAsync(address, ipFamily === "ipv6", count, sourceAddr, numeric, size, deadline, timeout);
    }

    try {
        return await pingAsync(destAddr, false, count, sourceAddr, numeric, size, deadline, timeout);
    } catch (e) {
        // If the host cannot be resolved, try again with ipv6
        log.debug("ping", "IPv6 error message: " + e.message);

        // As node-ping does not report a specific error for this, try again if it is an empty message with ipv6 no matter what.
        if (!e.message) {
            return await pingAsync(destAddr, true, count, sourceAddr, numeric, size, deadline, timeout);
        } else {
            throw e;
        }
    }
}

/**
 * Ping the specified machine
 * @param {string} destAddr Hostname / IP address of machine to ping
 * @param {boolean} ipv6 Should IPv6 be used?
 * @param {number} count Number of packets to send before stopping
 * @param {string} sourceAddr Source address for sending/receiving echo requests
 * @param {boolean} numeric If true, IP addresses will be output instead of symbolic hostnames
 * @param {number} size Size (in bytes) of echo request to send
 * @param {number} deadline Maximum time in seconds before ping stops, regardless of packets sent
 * @param {number} timeout Maximum time in seconds to wait for each response
 * @returns {Promise<number>} Time for ping in ms rounded to nearest integer
 */
function pingAsync(
    destAddr,
    ipv6 = false,
    count = PING_COUNT_DEFAULT,
    sourceAddr = "",
    numeric = true,
    size = PING_PACKET_SIZE_DEFAULT,
    deadline = PING_GLOBAL_TIMEOUT_DEFAULT,
    timeout = PING_PER_REQUEST_TIMEOUT_DEFAULT
) {
    destAddr = normalizeDestAddr(destAddr);

    return new Promise((resolve, reject) => {
        pingLib.promise
            .probe(destAddr, {
                v6: ipv6,
                min_reply: count,
                sourceAddr: sourceAddr,
                numeric: numeric,
                packetSize: size,
                deadline: deadline,
                timeout: timeout,
            })
            .then((res) => {
                // If ping failed, it will set field to unknown
                if (res.alive) {
                    resolve(res.time);
                } else {
                    reject(new Error(res.output));
                }
            })
            .catch((err) => {
                reject(err);
            });
    });
}

/**
 * Normalise a ping target: IDN hostnames become Punycode, IPv6 literals lose their brackets
 * @param {string} destAddr Hostname / IP address of machine to ping
 * @returns {string} Hostname or IP address as ping expects it
 */
function normalizeDestAddr(destAddr) {
    try {
        const url = new URL(`http://${destAddr}`);
        destAddr = url.hostname;
        if (destAddr.startsWith("[") && destAddr.endsWith("]")) {
            destAddr = destAddr.slice(1, -1);
        }
    } catch (e) {
        // ignore
    }
    return destAddr;
}

/**
 * Resolve a ping target to an address of one IP version, as `ping -4` / `ping -6` would.
 * ping is then handed that literal address, which pins the IP version with every ping
 * implementation (iputils, BusyBox, GNU inetutils, macOS, BSD and Windows), whether or not
 * it has the -4 / -6 options.
 * @param {string} destAddr Hostname / IP address of machine to ping
 * @param {string} ipFamily "ipv4" or "ipv6"
 * @param {Function} lookup DNS lookup function, with the signature of dns.promises.lookup
 * @returns {Promise<string>} IPv4 or IPv6 address to ping
 * @throws {Error} If the target cannot be resolved to an address of that IP version
 */
async function resolveForIpFamily(destAddr, ipFamily, lookup = dns.promises.lookup) {
    const family = ipFamily === "ipv6" ? 6 : 4;
    const host = normalizeDestAddr(destAddr);

    // dns.lookup() hands back IP literals as they are, whatever family was asked for
    const literalFamily = net.isIP(host);
    if (literalFamily) {
        if (literalFamily !== family) {
            throw new Error(`${host} is an IPv${literalFamily} address, but the IP family is set to IPv${family}`);
        }
        return host;
    }

    let result;
    try {
        result = await lookup(host, { family });
    } catch (e) {
        throw new Error(`Cannot resolve ${host} to an IPv${family} address: ${e.message}`);
    }
    return result.address;
}

class PingMonitorType extends MonitorType {
    name = "ping";

    /**
     * @inheritdoc
     */
    async check(monitor, heartbeat, _server) {
        heartbeat.ping = await ping(
            monitor.hostname,
            monitor.ping_count,
            "",
            monitor.ping_numeric,
            monitor.packetSize,
            monitor.timeout,
            monitor.ping_per_request_timeout,
            monitor.ipFamily
        );
        heartbeat.msg = "";
        heartbeat.status = UP;
    }
}

module.exports = {
    PingMonitorType,
    ping,
    pingAsync,
    resolveForIpFamily,
};
