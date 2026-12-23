import { useTranslation } from 'react-i18next';
import { Check, Lock, Trophy } from 'lucide-react';
import {
  isRevealPhase,
  type SanitizedQuizPayload,
} from '@quantum-race/suit-renderers/minigame-models';
import { LiveQuiz } from './LiveQuiz';

interface QuizPageProps {
  onOpenObs?: () => void;
}

/**
 * SC Quiz! live desktop console wired directly to the Rust engine (`SQP-046` / `SQP-067`).
 * Strict pre-reveal secrecy: never displays the correct option before `reveal` or `finished`.
 */
export function QuizPage(props: QuizPageProps) {
  return <LiveQuiz {...props} stage={(overlay) => <QuizStage overlay={overlay} />} />;
}

function QuizStage({ overlay }: { overlay: SanitizedQuizPayload }) {
  const { t } = useTranslation();
  const revealed = isRevealPhase(overlay.phase);
  return (
    <div className="suit-quiz-stage">
      <div className="suit-quiz-q-head">
        {overlay.category && <span className="suit-cmd-chip">{overlay.category}</span>}
        {overlay.shields && (
          <div className="suit-arcade-chips suit-num">
            <span className="suit-cmd-chip">T1: {overlay.shields.tier1}</span>
            <span className="suit-cmd-chip">T2: {overlay.shields.tier2}</span>
            <span className="suit-cmd-chip">T3: {overlay.shields.tier3}</span>
          </div>
        )}
      </div>

      <p className="suit-quiz-question">{overlay.question}</p>

      <div className="suit-quiz-options">
        {overlay.options.map((opt) => {
          const isCorrect = revealed && overlay.correctOptionKey === opt.key;
          return (
            <div key={opt.key} className={`suit-quiz-option${isCorrect ? ' is-correct' : ''}`}>
              <span className="suit-cmd-chip suit-num">{opt.key}</span>
              <span className="suit-quiz-option-label">{opt.label}</span>
              {revealed && opt.votes !== undefined && (
                <span className="suit-num suit-hint">
                  {t('quiz.votesCount', { count: opt.votes })}
                </span>
              )}
              {isCorrect && <Check size={15} aria-hidden />}
            </div>
          );
        })}
      </div>

      {revealed && overlay.explanation && <p className="suit-panel-desc">{overlay.explanation}</p>}
      {!revealed ? (
        <div className="suit-arcade-secret-row">
          <Lock size={14} aria-hidden />
          <span>{t('quiz.hiddenAnswerNotice')}</span>
        </div>
      ) : (
        overlay.leaderboard.length > 0 && (
          <div className="suit-arcade-winners" role="status">
            <div className="suit-arcade-winners-head">
              <Trophy size={16} aria-hidden />
              <span className="suit-title">{t('quiz.leaderboardTitle')}</span>
            </div>
            <div className="suit-arcade-chips">
              {overlay.leaderboard.map((entry) => (
                <span key={entry.rank} className="suit-cmd-chip suit-num">
                  #{entry.rank} {entry.displayName} ({entry.score})
                  {overlay.phase === 'finished' &&
                    overlay.config &&
                    !overlay.winner &&
                    (entry.paid ?? 0) > 0 && (
                      <>
                        {' '}
                        · {entry.paid ?? 0} {overlay.config.prizeKind === 'qc' ? 'QC' : 'Tickets'}
                      </>
                    )}
                </span>
              ))}
            </div>
          </div>
        )
      )}
    </div>
  );
}
