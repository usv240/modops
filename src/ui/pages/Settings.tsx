import { Devvit, useState } from '@devvit/public-api'
import { writeJson } from '../../store/helpers.js'
import { keys }      from '../../store/keys.js'
import type { AppSettings } from '../../types.js'
import { appConfig as config } from '../../config.js'

const TZ_OPTIONS = [
  { label: 'UTC−8  Pacific (PST)',    value: '-8'   },
  { label: 'UTC−7  Mountain (MST)',   value: '-7'   },
  { label: 'UTC−6  Central (CST)',    value: '-6'   },
  { label: 'UTC−5  Eastern (EST)',    value: '-5'   },
  { label: 'UTC+0  UTC / London',     value: '0'    },
  { label: 'UTC+1  Central Europe',   value: '1'    },
  { label: 'UTC+2  Eastern Europe',   value: '2'    },
  { label: 'UTC+5:30  India (IST)',   value: '5.5'  },
  { label: 'UTC+8  China / Singapore', value: '8'  },
  { label: 'UTC+9  Japan (JST)',      value: '9'    },
  { label: 'UTC+10  Australia East',  value: '10'   },
  { label: 'UTC+12  New Zealand',     value: '12'   },
]

export const Settings: Devvit.CustomPostComponent = (context) => {
  const [saved, setSaved] = useState(false)

  const [surgeEnabled, setSurgeEnabled] = useState(true)
  const [demoMode, setDemoMode]         = useState(config.demo.enabled)
  const [tzIndex, setTzIndex]           = useState(4)   // default UTC (index 4)

  async function saveSettings(): Promise<void> {
    const tzOffset = parseFloat(TZ_OPTIONS[tzIndex]?.value ?? '0')
    const settings: AppSettings = {
      trustGreenThreshold: config.trust.greenThreshold,
      trustRedThreshold:   config.trust.redThreshold,
      surgeAlertEnabled:   surgeEnabled,
      surgeLeadTimeHours:  2,
      demoMode,
      timezoneOffsetHours: tzOffset,
    }
    await writeJson(context.kvStore, keys.settings(), settings)
    setSaved(true)
  }

  const currentTz = TZ_OPTIONS[tzIndex]?.label ?? 'UTC'

  return (
    <blocks height="tall">
      <vstack gap="medium" padding="medium">
        <text size="xlarge" weight="bold">Settings</text>
        <text size="small" color="neutral-content-weak">
          All defaults work well for most subreddits.
        </text>

        {/* Timezone */}
        <vstack gap="small">
          <text size="medium" weight="bold">Timezone</text>
          <text size="small" color="neutral-content-weak">
            Surge alerts and coverage times are shown in this timezone.
          </text>
          <text size="small">Currently: {currentTz}</text>
          <hstack gap="small">
            <button
              size="small"
              appearance="secondary"
              onPress={() => setTzIndex(Math.max(0, tzIndex - 1))}
            >
              Prev
            </button>
            <button
              size="small"
              appearance="secondary"
              onPress={() => setTzIndex(Math.min(TZ_OPTIONS.length - 1, tzIndex + 1))}
            >
              Next
            </button>
          </hstack>
        </vstack>

        {/* Surge alerts */}
        <vstack gap="small">
          <text size="medium" weight="bold">Surge Alerts</text>
          <hstack gap="small" alignment="middle start">
            <text size="small">Surge warning notifications</text>
            <text size="small" weight="bold">{surgeEnabled ? 'On' : 'Off'}</text>
          </hstack>
          <button
            size="small"
            appearance="secondary"
            onPress={() => setSurgeEnabled(!surgeEnabled)}
          >
            {surgeEnabled ? 'Turn off' : 'Turn on'}
          </button>
        </vstack>

        {/* Demo mode */}
        <vstack gap="small">
          <text size="medium" weight="bold">Demo Mode</text>
          <text size="small" color="neutral-content-weak">
            Shows pre-seeded example data instead of live queue data.
          </text>
          <button
            size="small"
            appearance="secondary"
            onPress={() => setDemoMode(!demoMode)}
          >
            {demoMode ? 'Switch to live data' : 'Enable demo mode'}
          </button>
        </vstack>

        <button appearance="primary" onPress={saveSettings}>
          {saved ? 'Saved' : 'Save settings'}
        </button>
      </vstack>
    </blocks>
  )
}
