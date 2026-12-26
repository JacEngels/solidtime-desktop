<script setup lang="ts">
import { computed } from 'vue'
import { CloudArrowUpIcon } from '@heroicons/vue/24/outline'
import { SecondaryButton, Switch } from '@solidtime/ui'
import SettingsGroup from './SettingsGroup.vue'
import SettingsRow from './SettingsRow.vue'
import { endpoint } from '../utils/oauth.ts'
import { dayjs } from '../utils/dayjs.ts'
import {
    activitySyncEnabled,
    activitySyncError,
    activitySyncLastSync,
    activitySyncStatus,
    syncActivityNow,
} from '../utils/activitySync.ts'

const statusText = computed(() => {
    switch (activitySyncStatus.value) {
        case 'syncing':
            return 'Syncing…'
        case 'ok':
            return activitySyncLastSync.value
                ? `Last synced ${dayjs(activitySyncLastSync.value).format('HH:mm')}`
                : 'Up to date'
        case 'server_disabled':
            return 'Activity tracking is turned off on the server. Enable it in your web profile to start uploading.'
        case 'unsupported':
            return 'This server does not support activity upload.'
        case 'error':
            return `Sync failed: ${activitySyncError.value ?? 'unknown error'}`
        default:
            return ''
    }
})

const isProblem = computed(() =>
    ['error', 'server_disabled', 'unsupported'].includes(activitySyncStatus.value)
)

function openActivityPage() {
    window.open(`${endpoint.value}/activity`)
}
</script>

<template>
    <SettingsGroup title="Activity sync" :icon="CloudArrowUpIcon">
        <SettingsRow as="label" title="Upload activity to solidtime">
            <template #description>
                Uploads your recorded app and window activity to your solidtime server, so it is
                merged across your devices. Only you can see it there. Exclusions are configured in
                your web profile and applied before anything leaves this computer. If you exclude
                websites, window titles of browsers whose address cannot be read are left out.
            </template>
            <Switch v-model="activitySyncEnabled" name="activitySync" />
        </SettingsRow>
        <SettingsRow v-if="activitySyncEnabled" title="Status">
            <template #description>
                <span
                    data-testid="activity-sync-status"
                    :class="isProblem ? 'text-red-600 dark:text-red-400' : ''">
                    {{ statusText }}
                </span>
            </template>
            <SecondaryButton
                class="text-xs py-1 px-2"
                :disabled="activitySyncStatus === 'syncing'"
                @click="syncActivityNow()">
                Sync now
            </SecondaryButton>
            <SecondaryButton class="text-xs py-1 px-2" @click="openActivityPage">
                Open activity
            </SecondaryButton>
        </SettingsRow>
    </SettingsGroup>
</template>
