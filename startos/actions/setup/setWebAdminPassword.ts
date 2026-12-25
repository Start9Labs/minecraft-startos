import { utils } from '@start9labs/start-sdk'
import {
  defaultWebAdminUsername,
  storeJson,
  watchStore,
} from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'

const passwordCharset = 'a-z,A-Z,1-9,!,@,$,%,&,*'
const passwordLength = 22

export const setWebAdminPassword = sdk.Action.withoutInput(
  'set-web-admin-password',
  async ({ effects }) => ({
    name: i18n('Set Web Admin Password'),
    description: i18n(
      'Generate a new random password for the RCON Web Admin UI. A new installation cannot start until a password has been set.',
    ),
    warning: (await watchStore(effects, (s) => s.webAdminPassword))
      ? i18n(
          'Replaces the Web Admin password. The current one stops working, and Web Admin restarts if it is running. Accounts added in Web Admin stay signed in and keep their passwords, but those that are not administrators must be assigned to the server again. Scheduled commands keep running. If someone else knew the old password, this alone may not shut them out: see the Instructions tab.',
        )
      : null,
    allowedStatuses: 'any',
    group: i18n('Setup'),
    visibility: 'enabled',
  }),
  async ({ effects }) => {
    const password = utils.getDefaultString({
      charset: passwordCharset,
      len: passwordLength,
    })
    // `merge` would replace a missing store with one that has no worlds.
    await storeJson.update(effects, (store) => {
      if (!store) throw new Error(i18n('Configuration not found.'))
      return { ...store, webAdminPassword: password }
    })

    return {
      version: '1',
      title: i18n('Web Admin Password Set'),
      message: i18n(
        'Your Web Admin password is shown below. Save it to a password manager before leaving this screen — StartOS will not show it again.',
      ),
      result: {
        type: 'group',
        value: [
          {
            type: 'single' as const,
            name: i18n('Username'),
            description: null,
            value: defaultWebAdminUsername,
            masked: false,
            copyable: true,
            qr: false,
            launchable: false,
          },
          {
            type: 'single' as const,
            name: i18n('Password'),
            description: null,
            value: password,
            masked: true,
            copyable: true,
            qr: false,
            launchable: false,
          },
        ],
      },
    }
  },
)
