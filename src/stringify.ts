import {
  COL_BIRTH_DATE,
  COL_FEDERATION,
  COL_FIDE_ID,
  COL_NAME,
  COL_PAIRING_NUMBER,
  COL_POINTS,
  COL_RANK,
  COL_RATING,
  COL_SEX,
  COL_TITLE,
  ROUND_ENTRY_LENGTH,
  ROUND_RESULTS_OFFSET,
} from './columns.js';

import type {
  Player,
  StringifyOptions,
  TeamRoundResult801,
  TeamRoundResult802,
  Version,
} from './types.js';
import type { Game, TournamentData } from '@echecs/tournament';

// Per-player round result reconstructed from CompletedRound[]
interface ReconstructedResult {
  color: 'b' | 'w' | '-';
  // eslint-disable-next-line unicorn/no-null -- null marks a bye with no opponent (public data shape)
  opponentId: string | null;
  result: string;
  round: number;
}

function byeKindToResult(kind: string): string {
  switch (kind) {
    case 'full': {
      return 'F';
    }
    case 'half': {
      return 'H';
    }
    case 'pairing': {
      return 'U';
    }
    case 'zero': {
      return 'Z';
    }
    default: {
      return 'Z';
    }
  }
}

function pad(value: string, length: number, align: 'left' | 'right'): string {
  return align === 'right' ? value.padStart(length) : value.padEnd(length);
}

function writeAt(buffer: string[], col: number, value: string): void {
  for (const [index, char] of [...value].entries()) {
    buffer[col + index] = char;
  }
}

/**
Reconstruct per-player round results from completedRounds[].
Returns an array of result entries sorted by round number.
*/
function reconstructPlayerResults(
  player: Player,
  data: TournamentData,
  version: Version,
): ReconstructedResult[] {
  const results: ReconstructedResult[] = [];

  for (const [roundIndex, round] of data.completedRounds.entries()) {
    const roundNumber = roundIndex + 1;

    // Check for bye first
    const bye = round.byes.find((b) => b.player === player.id);
    if (bye !== undefined) {
      // TRF26 carries point byes (full/half/zero) as 240 records; pairing
      // byes stay as player-line U codes (tag 240 has no pairing type)
      if (version === 'TRF26' && bye.kind !== 'pairing') {
        continue;
      }
      const result = byeKindToResult(bye.kind);
      results.push({
        color: '-',
        // eslint-disable-next-line unicorn/no-null
        opponentId: null,
        result,
        round: roundNumber,
      });
      continue;
    }

    // Find the game involving this player
    const game = round.games.find(
      (g) => 'result' in g && (g.white === player.id || g.black === player.id),
    ) as Game | undefined;

    if (game === undefined) {
      continue;
    }

    const isWhite = game.white === player.id;
    const opponentId = isWhite ? game.black : game.white;
    const color: 'w' | 'b' = isWhite ? 'w' : 'b';

    let result: string;

    if ('forfeit' in game && game.forfeit !== undefined) {
      if (game.forfeit === 'both') {
        result = '-';
      } else if (
        (isWhite && game.forfeit === 'black') ||
        (!isWhite && game.forfeit === 'white')
      ) {
        // This player wins by forfeit
        result = '+';
      } else {
        // This player forfeits
        result = '-';
      }
    } else {
      // Rated or unrated game
      const isRated = !('rated' in game) || (game.rated ?? true);
      if (game.result === 'draw') {
        result = isRated ? '=' : 'D';
      } else if (
        (isWhite && game.result === 'white') ||
        (!isWhite && game.result === 'black')
      ) {
        // This player wins
        result = isRated ? '1' : 'W';
      } else {
        // This player loses
        result = isRated ? '0' : 'L';
      }
    }

    results.push({
      color,
      opponentId,
      result,
      round: roundNumber,
    });
  }

  return results;
}

function stringifyPlayerLine(
  player: Player,
  playerIndex: number,
  data: TournamentData,
  version: Version,
  onWarning?: StringifyOptions['onWarning'],
): string {
  function warnIfTruncated(
    value: string,
    field: string,
    max: number,
    col: number,
  ): void {
    if (value.length > max) {
      onWarning?.({
        column: col + 1,
        line: playerIndex + 1,
        message: `Player ${playerIndex + 1}: ${field} exceeds ${max} characters and will be truncated`,
        offset: 0,
      });
    }
  }

  // Build a character buffer pre-filled with spaces up to rank column end
  const buffer: string[] = Array.from({ length: COL_RANK + 5 }, () => ' ');

  // Record type
  buffer[0] = '0';
  buffer[1] = '0';
  buffer[2] = '1';

  // Pairing number — use startingRank if available, otherwise numeric id
  const pairingNumber = player.startingRank ?? Number(player.id);
  writeAt(buffer, COL_PAIRING_NUMBER, pad(String(pairingNumber), 4, 'right'));

  // Sex — single char at col 9
  if (player.sex !== undefined) {
    buffer[COL_SEX] = player.sex;
  }

  // Title — left-aligned in 4 chars at col 10
  if (player.title !== undefined) {
    writeAt(buffer, COL_TITLE, pad(player.title, 4, 'left'));
  }

  // Name — left-aligned in 33 chars at col 14
  const name = player.name ?? '';
  warnIfTruncated(name, 'name', 33, COL_NAME);
  writeAt(buffer, COL_NAME, pad(name.slice(0, 33), 33, 'left'));

  // Rating — right-aligned in 4 chars at col 48
  if (player.rating !== undefined) {
    writeAt(buffer, COL_RATING, pad(String(player.rating), 4, 'right'));
  }

  // Federation — left-aligned in 3 chars at col 53
  if (player.federation !== undefined) {
    warnIfTruncated(player.federation, 'federation', 3, COL_FEDERATION);
    writeAt(
      buffer,
      COL_FEDERATION,
      pad(player.federation.slice(0, 3), 3, 'left'),
    );
  }

  // FIDE ID — left-aligned in 12 chars at col 57
  if (player.fideId !== undefined) {
    warnIfTruncated(player.fideId, 'fideId', 12, COL_FIDE_ID);
    writeAt(buffer, COL_FIDE_ID, pad(player.fideId.slice(0, 12), 12, 'left'));
  }

  // Birth date — left-aligned in 10 chars at col 70
  if (player.birthDate !== undefined) {
    warnIfTruncated(player.birthDate, 'birthDate', 10, COL_BIRTH_DATE);
    writeAt(
      buffer,
      COL_BIRTH_DATE,
      pad(player.birthDate.slice(0, 10), 10, 'left'),
    );
  }

  // Points — right-aligned in 4 chars at col 80, always one decimal place
  const pointsString = player.points.toFixed(1);
  writeAt(buffer, COL_POINTS, pad(pointsString, 4, 'right'));

  // Rank — right-aligned in 5 chars at col 84
  writeAt(buffer, COL_RANK, pad(String(player.rank), 5, 'right'));

  // Round results — reconstruct from completedRounds
  const results = reconstructPlayerResults(player, data, version);

  if (results.length > 0) {
    for (const result of results) {
      const slot =
        ROUND_RESULTS_OFFSET + (result.round - 1) * ROUND_ENTRY_LENGTH;
      // Extend buffer if needed
      while (buffer.length < slot + ROUND_ENTRY_LENGTH) {
        buffer.push(' ');
      }

      const opponentString =
        result.opponentId === null
          ? '0000'
          : String(Number(result.opponentId)).padStart(4, ' ');
      const entry = `${opponentString} ${result.color} ${result.result}  `;
      writeAt(buffer, slot, entry);
    }
    // Trim trailing spaces only up to the rounds section; keep round entries intact
    const header = buffer.slice(0, ROUND_RESULTS_OFFSET).join('').trimEnd();
    const rounds = buffer.slice(ROUND_RESULTS_OFFSET).join('');
    return header.padEnd(ROUND_RESULTS_OFFSET) + rounds;
  }

  return buffer.join('').trimEnd();
}

export default function stringify(
  data: TournamentData,
  options?: StringifyOptions,
): string {
  const lines: string[] = [];

  const version: Version = options?.version ?? 'TRF16';
  const meta = data.metadata;

  if (version === 'TRF26') {
    const comments = meta?.comments ?? [];
    for (const comment of comments) {
      lines.push(`### ${comment}`);
    }
  }

  if (meta?.name !== undefined) {
    lines.push(`012 ${meta.name}`);
  }
  if (meta?.city !== undefined) {
    lines.push(`022 ${meta.city}`);
  }
  if (meta?.federation !== undefined) {
    lines.push(`032 ${meta.federation}`);
  }
  if (meta?.startDate !== undefined) {
    lines.push(`042 ${meta.startDate}`);
  }
  if (meta?.endDate !== undefined) {
    lines.push(`052 ${meta.endDate}`);
  }

  const numberOfPlayers = options?.numberOfPlayers ?? data.players.length;
  if (numberOfPlayers > 0) {
    lines.push(`062 ${numberOfPlayers}`);
  }

  const numberOfRatedPlayers =
    options?.numberOfRatedPlayers ??
    data.players.filter((p) => p.rating !== undefined).length;
  if (numberOfRatedPlayers > 0) {
    lines.push(`072 ${numberOfRatedPlayers}`);
  }

  const numberOfTeams = options?.numberOfTeams ?? (data.teams ?? []).length;
  if (numberOfTeams > 0) {
    lines.push(`082 ${numberOfTeams}`);
  }

  if (meta?.tournamentType !== undefined) {
    lines.push(`092 ${meta.tournamentType}`);
  }
  if (meta?.chiefArbiter !== undefined) {
    lines.push(`102 ${meta.chiefArbiter}`);
  }
  const deputyArbiters = meta?.deputyArbiters ?? [];
  for (const arbiter of deputyArbiters) {
    lines.push(`112 ${arbiter}`);
  }
  if (meta?.timeControl !== undefined) {
    lines.push(`122 ${meta.timeControl}`);
  }
  if (meta?.roundDates !== undefined && meta.roundDates.length > 0) {
    // Round dates occupy 10-char slots starting at col 91 (same as 001 round results).
    const buffer: string[] = Array.from(
      { length: ROUND_RESULTS_OFFSET },
      () => ' ',
    );
    buffer[0] = '1';
    buffer[1] = '3';
    buffer[2] = '2';
    for (const [index, date] of meta.roundDates.entries()) {
      const pos = ROUND_RESULTS_OFFSET + index * ROUND_ENTRY_LENGTH;
      while (buffer.length < pos + ROUND_ENTRY_LENGTH) {
        buffer.push(' ');
      }
      writeAt(buffer, pos, date.slice(0, 8));
    }
    lines.push(buffer.join('').trimEnd());
  }
  if (version !== 'TRF26' && data.totalRounds > 0) {
    lines.push(`XXR ${data.totalRounds}`);
  }

  if (data.withdrawnPlayers !== undefined && data.withdrawnPlayers.length > 0) {
    lines.push(`XXZ ${data.withdrawnPlayers.join(' ')}`);
  }

  const playerAccelerations = data.playerAccelerations ?? [];
  for (const pa of playerAccelerations) {
    const pointsPart = pa.points
      .map((p) => pad(p.toFixed(1), 4, 'right'))
      .join(' ');
    lines.push(`XXA${pad(pa.playerId, 4, 'right')} ${pointsPart}`);
  }

  {
    const xxcParts: string[] = [
      ...(options?.useRankingId === true ? ['rank'] : []),
      ...(version === 'TRF26' || options?.initialColour === undefined
        ? []
        : [options.initialColour === 'W' ? 'white1' : 'black1']),
    ];
    if (xxcParts.length > 0) {
      lines.push(`XXC ${xxcParts.join(' ')}`);
    }
  }

  {
    const s = data.scoringSystem;
    if (s !== undefined) {
      const xxsColourCodes: [string, number | undefined][] = [
        ['WW', s.whiteWin],
        ['BW', s.blackWin],
        ['WD', s.whiteDraw],
        ['BD', s.blackDraw],
        ['WL', s.whiteLoss],
        ['BL', s.blackLoss],
        ['ZPB', s.zeroPointBye],
        ['HPB', s.halfPointBye],
        ['FPB', s.fullPointBye],
        ['FW', s.forfeitWin],
        ['FL', s.forfeitLoss],
      ];
      const xxsColourEntries = xxsColourCodes.filter(
        (c): c is [string, number] => c[1] !== undefined,
      );
      if (xxsColourEntries.length > 0) {
        const pabEntries: [string, number][] =
          s.pairingAllocatedBye === undefined
            ? []
            : [['PAB', s.pairingAllocatedBye]];
        const allEntries: [string, number][] = [
          ...xxsColourEntries,
          ...pabEntries,
        ];
        const parts = allEntries.map(
          ([code, pts]) => `${code}=${pts.toFixed(1)}`,
        );
        lines.push(`XXS ${parts.join(' ')}`);
      }
    }
  }

  if (version === 'TRF26') {
    if (data.totalRounds > 0) {
      lines.push(`142 ${data.totalRounds}`);
    }
    if (options?.initialColour !== undefined) {
      lines.push(`152 ${options.initialColour}`);
    }
    if (data.scoringSystem !== undefined) {
      const s = data.scoringSystem;
      const codes: [string, number | undefined][] = [
        ['W', s.win],
        ['D', s.draw],
        ['L', s.loss],
        ['A', s.absence],
        ['P', s.pairingAllocatedBye],
        ['X', s.unknown],
      ];
      const entries = codes
        .filter((c): c is [string, number] => c[1] !== undefined)
        .map(([code, pts]) => `${code}${pad(pts.toFixed(1), 4, 'right')}`);
      if (entries.length > 0) {
        lines.push(`162  ${entries.join(' '.repeat(4))}`);
      }
    }
    if (meta?.startingRankMethod !== undefined) {
      lines.push(`172 ${meta.startingRankMethod}`);
    }
    if (meta?.pairingController !== undefined) {
      lines.push(`182 ${meta.pairingController}`);
    }
    if (options?.encodedTournamentType !== undefined) {
      lines.push(`192 ${options.encodedTournamentType}`);
    }
    if (data.tiebreaks !== undefined && data.tiebreaks.length > 0) {
      lines.push(`202 ${data.tiebreaks.join(',')}`);
    }
    if (
      options?.standingsTiebreaks !== undefined &&
      options.standingsTiebreaks.length > 0
    ) {
      lines.push(`212 ${options.standingsTiebreaks.join(',')}`);
    }
    if (options?.encodedTimeControl !== undefined) {
      lines.push(`222 ${options.encodedTimeControl}`);
    }
    if (options?.colourSequence !== undefined) {
      lines.push(`352 ${options.colourSequence}`);
    }
    if (options?.teamScoringSystem !== undefined) {
      lines.push(`362 ${options.teamScoringSystem}`);
    }
  }

  for (const [index, player] of data.players.entries()) {
    lines.push(
      stringifyPlayerLine(player, index, data, version, options?.onWarning),
    );
  }

  // NRS records — emitted after all 001 records, TRF26 only
  if (version === 'TRF26') {
    for (const player of data.players) {
      const nationalRatings = player.nationalRatings ?? [];
      for (const nrs of nationalRatings) {
        const buffer: string[] = Array.from(
          { length: COL_RANK + 5 },
          () => ' ',
        );
        // Federation code as record type (3 chars)
        writeAt(buffer, 0, nrs.federation.slice(0, 3));
        const nrsPairingNumber = player.startingRank ?? Number(player.id);
        writeAt(
          buffer,
          COL_PAIRING_NUMBER,
          pad(String(nrsPairingNumber), 4, 'right'),
        );
        // NationalRating from @echecs/tournament has no sex field; use player's
        // sex for NRS records as per TRF26 spec
        if (player.sex !== undefined) {
          buffer[COL_SEX] = player.sex;
        }
        if (nrs.classification !== undefined) {
          writeAt(
            buffer,
            COL_TITLE,
            pad(nrs.classification.slice(0, 3), 3, 'left'),
          );
        }
        // Use player's name for the NRS record (TRF26 spec mirrors the player name)
        if (player.name !== undefined) {
          writeAt(buffer, COL_NAME, pad(player.name.slice(0, 33), 33, 'left'));
        }
        writeAt(buffer, COL_RATING, pad(String(nrs.rating), 4, 'right'));
        if (nrs.nationalId !== undefined) {
          writeAt(
            buffer,
            COL_FIDE_ID,
            pad(nrs.nationalId.slice(0, 12), 12, 'left'),
          );
        }
        // Use player's birthDate for NRS records
        if (player.birthDate !== undefined) {
          writeAt(
            buffer,
            COL_BIRTH_DATE,
            pad(player.birthDate.slice(0, 10), 10, 'left'),
          );
        }
        lines.push(buffer.join('').trimEnd());
      }
    }
  }

  // 240 — Bye records (TRF26 only) — derived from completedRounds byes,
  // grouped by round and kind, max 3 player ids per record
  if (version === 'TRF26') {
    const groups = new Map<
      string,
      { kind: string; playerIds: string[]; round: number }
    >();
    for (const [roundIndex, round] of data.completedRounds.entries()) {
      for (const bye of round.byes) {
        // pairing byes are written as player-line U codes (no 240 type)
        if (bye.kind === 'pairing') {
          continue;
        }
        const key = `${roundIndex + 1}:${bye.kind}`;
        const group = groups.get(key) ?? {
          kind: bye.kind,
          playerIds: [],
          round: roundIndex + 1,
        };
        group.playerIds.push(bye.player);
        groups.set(key, group);
      }
    }
    for (const group of groups.values()) {
      const type = byeKindToResult(group.kind);
      for (let index = 0; index < group.playerIds.length; index += 3) {
        const chunk = group.playerIds.slice(index, index + 3);
        const ids = chunk
          .map((id) => String(Number(id)).padStart(3, '0').padStart(4))
          .join(' ');
        lines.push(
          `240 ${type} ${String(group.round).padStart(3, '0')} ${ids}`,
        );
      }
    }
  }

  // 250 — Accelerated rounds (TRF26 only)
  if (version === 'TRF26') {
    const acceleratedRounds = data.acceleratedRounds ?? [];
    for (const accumulator of acceleratedRounds) {
      lines.push(
        `250 ${accumulator.matchPoints.toFixed(1).padStart(4)} ${accumulator.gamePoints.toFixed(1).padStart(4)} ${String(accumulator.firstRound).padStart(3)} ${String(accumulator.lastRound).padStart(3)} ${String(Number(accumulator.firstPlayerId)).padStart(4)} ${String(Number(accumulator.lastPlayerId)).padStart(4)}`,
      );
    }
  }

  // XXP — Forbidden pairs (all versions; round sentinel 0/0)
  const prohibitedPairings = data.prohibitedPairings ?? [];
  for (const pp of prohibitedPairings) {
    if (!(pp.firstRound === 0 && pp.lastRound === 0)) {
      continue;
    }

    const idPart = pp.playerIds.join(' ');
    lines.push(`XXP ${idPart}`);
  }

  // 260 — Prohibited pairings (TRF26 only)
  if (version === 'TRF26') {
    for (const pp of prohibitedPairings) {
      if (pp.firstRound === 0 && pp.lastRound === 0) {
        continue;
      }

      const idPart = pp.playerIds
        .map((id) => String(Number(id)).padStart(4))
        .join(' ');
      lines.push(
        `260 ${String(pp.firstRound).padStart(3)} ${String(pp.lastRound).padStart(3)} ${idPart}`,
      );
    }
  }

  // 299 — Abnormal points (TRF26 only) — from options
  if (version === 'TRF26') {
    const abnormalPoints = options?.abnormalPoints ?? [];
    for (const ab of abnormalPoints) {
      const roundPart =
        ab.round === 0 ? ' '.repeat(3) : String(ab.round).padStart(3);
      const idPart =
        ab.playerIds.length === 0
          ? ''
          : ' ' +
            ab.playerIds.map((id) => String(Number(id)).padStart(4)).join(' ');
      lines.push(
        `299 ${ab.type}  ${ab.matchPoints.toFixed(1).padStart(4)}  ${ab.gamePoints.toFixed(1).padStart(4)}  ${roundPart}${idPart}`,
      );
    }
  }

  // 300 — Out-of-order lineups (TRF26 only) — from options
  if (version === 'TRF26') {
    const outOfOrderLineups = options?.outOfOrderLineups ?? [];
    for (const ool of outOfOrderLineups) {
      const idPart = ool.playerIds
        .map((id) => (id === null ? '0000' : String(Number(id)).padStart(4)))
        .join(' ');
      lines.push(
        `300 ${String(ool.round).padStart(3)} ${String(Number(ool.teamId)).padStart(3)} ${String(Number(ool.opponentTeamId)).padStart(3)} ${idPart}`,
      );
    }
  }

  // 320 — Team PAB (TRF26 only) — from options
  if (version === 'TRF26' && options?.teamPairingAllocatedByes !== undefined) {
    const pab = options.teamPairingAllocatedByes;
    const roundParts = pab.teamIdPerRound
      .map((id) => (id === null ? '000' : String(Number(id)).padStart(3)))
      .join(' ');
    lines.push(
      `320 ${pab.matchPoints.toFixed(1).padStart(4)} ${pab.gamePoints.toFixed(1).padStart(4)} ${roundParts}`,
    );
  }

  // 330 — Forfeited matches (TRF26 only) — from options
  if (version === 'TRF26') {
    const forfeitedMatches = options?.forfeitedMatches ?? [];
    for (const fm of forfeitedMatches) {
      lines.push(
        `330 ${fm.type} ${String(fm.round).padStart(3)} ${String(Number(fm.whiteTeamId)).padStart(3)} ${String(Number(fm.blackTeamId)).padStart(3)}`,
      );
    }
  }

  // Team records (310) — TRF26 only
  if (version === 'TRF26') {
    const teams = data.teams ?? [];
    for (const team of teams) {
      const buffer: string[] = Array.from({ length: 72 }, () => ' ');
      buffer[0] = '3';
      buffer[1] = '1';
      buffer[2] = '0';
      const teamIdString = String(Number(team.id));
      writeAt(buffer, 4, pad(teamIdString, 3, 'right'));
      writeAt(buffer, 8, pad(team.name.slice(0, 32), 32, 'left'));
      if (team.nickname !== undefined) {
        writeAt(buffer, 41, pad(team.nickname.slice(0, 5), 5, 'left'));
      }
      writeAt(buffer, 54, pad(team.matchPoints.toFixed(1), 6, 'right'));
      writeAt(buffer, 61, pad(team.gamePoints.toFixed(1), 6, 'right'));
      writeAt(buffer, 68, pad(String(team.rank), 3, 'right'));
      for (const [index, id] of team.playerIds.entries()) {
        const pos = 73 + index * 5;
        while (buffer.length < pos + 4) {
          buffer.push(' ');
        }
        const idString = String(Number(id));
        writeAt(buffer, pos, pad(idString, 4, 'right'));
      }
      lines.push(buffer.join('').trimEnd());
    }
  }

  // 801/802 — Team round-by-round results (TRF26 only) — from options
  if (version === 'TRF26') {
    const teamRoundResults = options?.teamRoundResults ?? [];
    for (const record of teamRoundResults) {
      if (record.tag === '801') {
        const buffer801: string[] = Array.from({ length: 22 }, () => ' ');
        writeAt(buffer801, 0, '801');
        const teamIdString801 = String(Number(record.teamId));
        writeAt(buffer801, 3, pad(teamIdString801, 4, 'right'));
        if (record.nickname !== undefined) {
          writeAt(buffer801, 7, pad(record.nickname.slice(0, 5), 5, 'left'));
        }
        writeAt(buffer801, 12, pad(String(record.matchPoints), 4, 'right'));
        writeAt(buffer801, 16, pad(record.gamePoints.toFixed(1), 6, 'right'));
        for (const r of record.results as TeamRoundResult801[]) {
          const pos = 22 + (r.round - 1) * 16;
          while (buffer801.length < pos + 16) {
            buffer801.push(' ');
          }
          if (r.type === undefined) {
            const oppString =
              r.opponentId === null ? '' : String(Number(r.opponentId));
            writeAt(buffer801, pos, `  ${pad(oppString, 3, 'right')} ${r.raw}`);
          } else {
            // Bye: write marker centered in block
            const BYE_MARKER_801: Record<string, string> = {
              FPB: 'FFFF',
              HPB: 'HHHH',
              PAB: 'PPPP',
              ZPB: 'ZZZZ',
            };
            const marker = BYE_MARKER_801[r.type] ?? 'ZZZZ';
            writeAt(buffer801, pos + 5, `  ${marker}       `);
          }
        }
        lines.push(buffer801.join('').trimEnd());
      } else {
        // 802
        const buffer802: string[] = Array.from({ length: 28 }, () => ' ');
        writeAt(buffer802, 0, '802');
        const teamIdString802 = String(Number(record.teamId));
        writeAt(buffer802, 4, pad(teamIdString802, 3, 'right'));
        if (record.nickname !== undefined) {
          writeAt(buffer802, 8, pad(record.nickname.slice(0, 5), 5, 'left'));
        }
        writeAt(buffer802, 14, pad(record.matchPoints.toFixed(1), 6, 'right'));
        writeAt(buffer802, 21, pad(record.gamePoints.toFixed(1), 6, 'right'));
        for (const r of record.results as TeamRoundResult802[]) {
          const pos = 28 + (r.round - 1) * 13;
          while (buffer802.length < pos + 13) {
            buffer802.push(' ');
          }
          if (r.type === undefined) {
            const oppString =
              r.opponentId === null ? '' : String(Number(r.opponentId));
            writeAt(buffer802, pos, pad(oppString, 3, 'right'));
            if (r.color !== undefined) {
              buffer802[pos + 4] = r.color;
            }
            writeAt(
              buffer802,
              pos + 6,
              pad(r.gamePoints.toFixed(1), 4, 'right'),
            );
            if (r.forfeit === true) {
              buffer802[pos + 10] = 'f';
            }
          } else {
            // Bye type
            writeAt(buffer802, pos, r.type);
            writeAt(
              buffer802,
              pos + 6,
              pad(r.gamePoints.toFixed(1), 4, 'right'),
            );
          }
        }
        lines.push(buffer802.join('').trimEnd());
      }
    }
  }

  return lines.join('\n');
}
