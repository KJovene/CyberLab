import { isIpv4, jitterMs, latencyMs, resolveHost } from "../../world/network";
import { unsupportedOption } from "../fs";
import type { Command } from "../types";

const MAX_COUNT = 100;

const ping: Command = {
  name: "ping",
  summary: "Teste si une machine répond sur le réseau.",
  manual: {
    synopsis: ["ping [-c nombre] cible"],
    description: [
      "ping vérifie qu'une machine est allumée et joignable : il envoie de petits messages (ICMP « echo request ») et attend la réponse. Chaque ligne « 64 bytes from … » est une réponse ; time est le temps aller-retour en millisecondes. La cible est une adresse IP ou un nom de machine.",
      "Attention : une machine qui ne répond pas au ping n'est pas forcément éteinte, un pare-feu peut bloquer ces messages. C'est pour cela que nmap propose -Pn.",
    ],
    options: [["-c n", "s'arrête après n paquets (4 par défaut dans CyberLab ; sous Linux, ping tourne jusqu'à Ctrl+C)."]],
    notSimulated: "-i, -W, -s, -t, -f, -b et ping6.",
    examples: [
      ["ping 10.10.0.10", "envoie 4 paquets à cette adresse."],
      ["ping -c 1 10.10.0.10", "un seul paquet, pour un test rapide."],
    ],
    seeAlso: ["nmap", "ip"],
  },
  run({ argv, world, events }) {
    let count = 4;
    let target: string | undefined;
    const args = argv.slice(1);
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "-c" || (a.startsWith("-c") && a.length > 2)) {
        const val = a === "-c" ? args[++i] : a.slice(2);
        if (val === undefined) {
          return { stdout: "", stderr: "ping: option requires an argument -- 'c'", exitCode: 2 };
        }
        if (!/^\d+$/.test(val) || Number(val) < 1) {
          return { stdout: "", stderr: `ping: invalid argument: '${val}'`, exitCode: 2 };
        }
        if (Number(val) > MAX_COUNT) {
          return { stdout: "", stderr: `ping: (CyberLab) -c limité à ${MAX_COUNT} paquets dans le simulateur.`, exitCode: 2 };
        }
        count = Number(val);
      } else if (a.startsWith("-") && a.length > 1) {
        return unsupportedOption("ping", a);
      } else {
        target = a;
      }
    }
    if (target === undefined) {
      return { stdout: "", stderr: "ping: usage error: Destination address required", exitCode: 2 };
    }

    const host = resolveHost(world, target);
    if (!host && !isIpv4(target)) {
      return { stdout: "", stderr: `ping: ${target}: Name or service not known`, exitCode: 2 };
    }
    const ip = host ? host.ip : target;
    const byName = host !== undefined && target !== host.ip;
    let out = `PING ${target} (${ip}) 56(84) bytes of data.\n`;

    // Chaque ping d'une adresse (connue ou non) est noté, qu'elle réponde ou pas.
    events.emit({ type: "ping_sent", host: ip, replied: host !== undefined && host.up });
    if (!host || !host.up) {
      out += `\n--- ${target} ping statistics ---\n`;
      out += `${count} packets transmitted, 0 received, 100% packet loss, time ${(count - 1) * 1000 + 3}ms\n`;
      return { stdout: out, exitCode: 1 };
    }

    const times: number[] = [];
    for (let seq = 1; seq <= count; seq++) {
      const t = latencyMs(ip) + jitterMs(ip, seq);
      times.push(t);
      const from = byName ? `${target} (${ip})` : ip;
      out += `64 bytes from ${from}: icmp_seq=${seq} ttl=64 time=${t.toFixed(3)} ms\n`;
    }
    const min = times.reduce((a, b) => Math.min(a, b), Infinity);
    const max = times.reduce((a, b) => Math.max(a, b), -Infinity);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const mdev = Math.sqrt(times.reduce((a, b) => a + (b - avg) ** 2, 0) / times.length);
    out += `\n--- ${target} ping statistics ---\n`;
    out += `${count} packets transmitted, ${count} received, 0% packet loss, time ${(count - 1) * 1001}ms\n`;
    out += `rtt min/avg/max/mdev = ${min.toFixed(3)}/${avg.toFixed(3)}/${max.toFixed(3)}/${mdev.toFixed(3)} ms\n`;
    events.emit({ type: "host_discovered", host: host.ip });
    return { stdout: out, exitCode: 0 };
  },
};

export const pingCommands: Command[] = [ping];
