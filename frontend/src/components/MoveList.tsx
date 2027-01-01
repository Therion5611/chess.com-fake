import { useEffect, useMemo, useRef, useState } from 'react';
import {
  isSymmetricClockConfig,
  isUnlimitedClockConfig,
  type LocalClockConfig,
  type SideTimeControl,
} from '../hooks/useChessClock';
import type { GameResult, MoveRecord } from '../types';

interface MoveListProps {
  history: MoveRecord[];
  result: GameResult;
  clockConfig: LocalClockConfig;
  whiteName?: string;
  blackName?: string;
  eventName?: string;
  filePrefix?: string;
}

interface MovePairRow {
  moveNumber: number;
  white?: { record: MoveRecord; plyIndex: number };
  black?: { record: MoveRecord; plyIndex: number };
}

function formatDateParts(date: Date): { pgnDate: string; isoDate: string } {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return {
    pgnDate: `${year}.${month}.${day}`,
    isoDate: `${year}-${month}-${day}`,
  };
}

function pairMoves(history: MoveRecord[]): MovePairRow[] {
  const rows: MovePairRow[] = [];

  for (let i = 0; i < history.length; i += 1) {
    const record = history[i];
    if (record.color === 'w') {
      rows.push({
        moveNumber: record.moveNumber,
        white: { record, plyIndex: i },
      });
    } else {
      const lastRow = rows[rows.length - 1];
      if (lastRow && lastRow.moveNumber === record.moveNumber && !lastRow.black) {
        lastRow.black = { record, plyIndex: i };
      } else {
        rows.push({
          moveNumber: record.moveNumber,
          black: { record, plyIndex: i },
        });
      }
    }
  }

  return rows;
}

function formatTcTag(side: SideTimeControl): string {
  return `${Math.floor(side.initialMs / 1000)}+${Math.floor(side.incrementMs / 1000)}`;
}

export function buildExportPgn(
  history: MoveRecord[],
  result: GameResult,
  clockConfig: LocalClockConfig,
  date: Date = new Date(),
  options: {
    whiteName?: string;
    blackName?: string;
    eventName?: string;
  } = {},
): string {
  const { pgnDate } = formatDateParts(date);
  const whiteName = options.whiteName ?? 'White';
  const blackName = options.blackName ?? 'Black';
  const eventName = options.eventName ?? 'Local Game';

  const timeControlHeaders = isUnlimitedClockConfig(clockConfig)
    ? ['[TimeControl "-"]']
    : isSymmetricClockConfig(clockConfig)
      ? [`[TimeControl "${formatTcTag(clockConfig.white)}"]`]
      : [
          '[TimeControl "-"]',
          `[WhiteTimeControl "${formatTcTag(clockConfig.white)}"]`,
          `[BlackTimeControl "${formatTcTag(clockConfig.black)}"]`,
        ];

  const headers = [
    `[Event "${eventName}"]`,
    '[Site "Chess Clone"]',
    `[Date "${pgnDate}"]`,
    '[Round "-"]',
    `[White "${whiteName}"]`,
    `[Black "${blackName}"]`,
    `[Result "${result}"]`,
    ...timeControlHeaders,
  ];

  const rows = pairMoves(history);
  const moveTokens: string[] = [];

  for (const row of rows) {
    if (row.white && row.black) {
      moveTokens.push(`${row.moveNumber}. ${row.white.record.san} ${row.black.record.san}`);
    } else if (row.white) {
      moveTokens.push(`${row.moveNumber}. ${row.white.record.san}`);
    } else if (row.black) {
      moveTokens.push(`${row.moveNumber}... ${row.black.record.san}`);
    }
  }

  const movetext = moveTokens.length > 0 ? `${moveTokens.join(' ')} ${result}` : result;
  return `${headers.join('\n')}\n\n${movetext}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to legacy textarea copy when clipboard permissions are unavailable.
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

/**
 * Scrollable paired move history list with PGN copy and download actions.
 */
export function MoveList({
  history,
  result,
  clockConfig,
  whiteName = 'White',
  blackName = 'Black',
  eventName = 'Local Game',
  filePrefix = 'chess-local',
}: MoveListProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<'idle' | 'copied' | 'failed'>('idle');

  const rows = useMemo(() => pairMoves(history), [history]);
  const latestPlyIndex = history.length - 1;
  const hasMoves = history.length > 0;

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    container.scrollTo({
      top: container.scrollHeight,
      behavior: history.length > 1 ? 'smooth' : 'auto',
    });
  }, [history.length]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const scheduleFeedbackReset = () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopyFeedback('idle');
      copyTimerRef.current = null;
    }, 2000);
  };

  const handleCopyPgn = async () => {
    if (!hasMoves) {
      return;
    }
    const pgnText = buildExportPgn(history, result, clockConfig, new Date(), {
      whiteName,
      blackName,
      eventName,
    });
    const copied = await copyTextToClipboard(pgnText);
    setCopyFeedback(copied ? 'copied' : 'failed');
    scheduleFeedbackReset();
  };

  const handleDownloadPgn = () => {
    if (!hasMoves) {
      return;
    }
    const now = new Date();
    const { isoDate } = formatDateParts(now);
    const pgnText = buildExportPgn(history, result, clockConfig, now, {
      whiteName,
      blackName,
      eventName,
    });
    const blob = new Blob([pgnText], { type: 'application/x-chess-pgn;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${filePrefix}-${isoDate}.pgn`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  return (
    <section className="panel-card move-history-card" aria-label="Move history">
      <div className="panel-card-header">
        <h2 className="panel-card-title">Move History</h2>
      </div>

      <div ref={scrollContainerRef} className="move-list-scroll">
        {rows.length > 0 && (
          <ol className="move-list-rows">
            {rows.map((row) => (
              <li key={row.moveNumber} className="move-row">
                <span className="move-number">{row.moveNumber}.</span>
                <span
                  className={`move-cell ${
                    row.white?.plyIndex === latestPlyIndex ? 'is-latest' : ''
                  }`}
                >
                  {row.white ? row.white.record.san : '...'}
                </span>
                <span
                  className={`move-cell ${
                    row.black?.plyIndex === latestPlyIndex ? 'is-latest' : ''
                  }`}
                >
                  {row.black ? row.black.record.san : ''}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="pgn-actions">
        <button
          type="button"
          className="btn-ghost"
          onClick={() => void handleCopyPgn()}
          disabled={!hasMoves}
        >
          {copyFeedback === 'copied'
            ? 'Copied!'
            : copyFeedback === 'failed'
              ? 'Copy Failed'
              : 'Copy PGN'}
        </button>
        <button
          type="button"
          className="btn-ghost"
          onClick={handleDownloadPgn}
          disabled={!hasMoves}
        >
          Download .pgn
        </button>
      </div>
    </section>
  );
}
