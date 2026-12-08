/**
 * Runs before every test file. The office's light follows the computer's clock
 * (decision 44); tests see it at noon, so whether people nap does not depend on when
 * the tests run.
 */
import { dayClock } from '../src/scene/daylight';

dayClock.minutes = () => 12 * 60;
