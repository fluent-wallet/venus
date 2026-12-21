import Button from '@components/Button';
import Checkbox from '@components/Checkbox';
import Sheet, { SheetBody, SheetFooter, SheetHandle, SheetScrollView } from '@components/Sheet';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import { useNetworks } from '@service/network';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { DappLogo } from '../Home/DappLogo';
import { type BuiltInDapp, findBuiltInDapp, getDappSupportedNetworks } from '../Home/dapps';
import { BrowserSiteIcon } from './BrowserSiteIcon';
import { DappSupportedNetworks } from './DappSupportedNetworks';

type Props = {
  url: string | null;
  isVisible?: boolean;
  onConfirm: (dontRemind: boolean) => Promise<void>;
  onCancel: () => void;
};

export default function ExternalWebsiteWarning({ url, isVisible = true, onConfirm, onCancel }: Props) {
  const { colors } = useTheme();
  const [showNotice, setShowNotice] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const dapp = url ? findBuiltInDapp(url) : undefined;

  const cancel = () => {
    onCancel();
    setShowNotice(false);
  };
  const confirm = async (dontRemind: boolean) => {
    setIsConfirming(true);
    try {
      await onConfirm(dontRemind);
      setShowNotice(false);
    } catch (error) {
      console.warn('[Browser] Failed to confirm website visit.', error);
    } finally {
      setIsConfirming(false);
    }
  };

  return (
    <Sheet
      isPresented={url !== null && isVisible}
      height={showNotice ? 'large' : { height: 620 }}
      containerColor={colors.bgFourth}
      dismissible={!isConfirming}
      onDismiss={cancel}
    >
      {url && (
        <WarningContent
          key={url}
          url={url}
          dapp={dapp}
          showNotice={showNotice}
          onShowNotice={() => setShowNotice(true)}
          isConfirming={isConfirming}
          onConfirm={confirm}
        />
      )}
    </Sheet>
  );
}

type WarningContentProps = {
  url: string;
  dapp: BuiltInDapp | undefined;
  showNotice: boolean;
  onShowNotice: () => void;
  isConfirming: boolean;
  onConfirm: (dontRemind: boolean) => Promise<void>;
};

function WarningContent({ url, dapp, showNotice, onShowNotice, isConfirming, onConfirm }: WarningContentProps) {
  const { colors, palette } = useTheme();
  const { t } = useTranslation();
  const { data: networks = [] } = useNetworks();
  const [acceptedRisk, setAcceptedRisk] = useState(true);
  const [dontRemind, setDontRemind] = useState(false);

  if (showNotice) {
    return (
      <>
        <SheetHandle />
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>
          {t('browser.externalWebsite.riskNotice')}
        </Text>
        <SheetScrollView contentContainerStyle={styles.noticeContent}>
          <SheetBody style={styles.notice}>
            {(['terms', 'disclaimer', 'risks'] as const).map((paragraph) => (
              <Text key={paragraph} style={[styles.noticeParagraph, { color: colors.textPrimary }]}>
                {t(`browser.externalWebsite.${paragraph}`)}
              </Text>
            ))}
          </SheetBody>
        </SheetScrollView>
        <SheetFooter>
          <Button loading={isConfirming} style={styles.confirmButton} onPress={() => onConfirm(dontRemind)} testID="browser-agree-risk">
            {t('browser.externalWebsite.agree')}
          </Button>
        </SheetFooter>
      </>
    );
  }

  return (
    <>
      <SheetHandle />
      <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>
        {t('browser.externalWebsite.title')}
      </Text>
      <SheetScrollView key="warning" contentContainerStyle={styles.scrollContent}>
        <SheetBody style={styles.warningBody}>
          <View style={styles.website}>
            {dapp ? <DappLogo id={dapp.id} /> : <BrowserSiteIcon />}
            <View style={styles.websiteDetails}>
              <Text style={[styles.name, { color: colors.textPrimary }]}>{dapp?.name ?? url}</Text>
              {dapp && <Text style={[styles.description, { color: colors.textPrimary }]}>{t(dapp.descriptionKey)}</Text>}
            </View>
          </View>
          <View style={[styles.divider, { backgroundColor: colors.borderFourth }]} />
          <View style={styles.body}>
            {dapp && <DappSupportedNetworks networks={getDappSupportedNetworks(dapp, networks)} />}
            <View style={styles.disclaimer}>
              <Text style={[styles.label, { color: colors.textSecondary }]}>{t('browser.externalWebsite.disclaimerTitle')}</Text>
              <Text style={[styles.description, { color: colors.textPrimary }]}>{t('browser.externalWebsite.shortDisclaimer')}</Text>
            </View>
          </View>
          <View style={styles.preferences}>
            <View style={styles.checkboxRow}>
              <Checkbox
                accessibilityRole="checkbox"
                accessibilityLabel={t('browser.externalWebsite.acceptRiskLabel')}
                accessibilityState={{ checked: acceptedRisk }}
                checked={acceptedRisk}
                onChange={setAcceptedRisk}
                disabled={isConfirming}
                checkColor={colors.textThird}
                hitSlop={8}
                testID="browser-accept-risk"
                style={[styles.acceptCheckbox, { backgroundColor: acceptedRisk ? palette.green4 : 'transparent', borderColor: palette.green4 }]}
              />
              <Text
                onPress={isConfirming ? undefined : () => setAcceptedRisk((checked) => !checked)}
                style={[styles.checkboxLabel, { color: colors.textPrimary }]}
              >
                <Trans
                  i18nKey="browser.externalWebsite.acceptRisk"
                  components={{
                    notice: (
                      <Text
                        key="risk-notice"
                        accessibilityRole="link"
                        testID="browser-risk-notice"
                        onPress={(event) => {
                          event.stopPropagation();
                          if (!isConfirming) onShowNotice();
                        }}
                        style={[styles.noticeLink, { color: colors.textNotice }]}
                      />
                    ),
                  }}
                />
              </Text>
            </View>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={t('browser.externalWebsite.dontRemind')}
              accessibilityState={{ checked: dontRemind }}
              disabled={isConfirming}
              onPress={() => setDontRemind((checked) => !checked)}
              style={styles.checkboxRow}
              testID="browser-dont-remind"
            >
              <Checkbox
                checked={dontRemind}
                checkColor={colors.textThird}
                style={{ backgroundColor: dontRemind ? palette.green4 : 'transparent', borderColor: palette.green4 }}
                pointerEvents="none"
              />
              <Text style={[styles.checkboxLabel, { color: colors.textPrimary }]}>{t('browser.externalWebsite.dontRemind')}</Text>
            </Pressable>
          </View>
        </SheetBody>
      </SheetScrollView>
      <SheetFooter>
        <Button
          loading={isConfirming}
          disabled={!acceptedRisk}
          style={styles.confirmButton}
          testID="browser-continue"
          onPress={() => {
            if (acceptedRisk) onConfirm(dontRemind);
          }}
        >
          {t('browser.externalWebsite.continue')}
        </Button>
      </SheetFooter>
    </>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 16, fontWeight: '600', lineHeight: 24, textAlign: 'center', paddingHorizontal: 16, paddingVertical: 8 },
  website: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  websiteDetails: { flex: 1, minWidth: 0, minHeight: 40, justifyContent: 'center', gap: 5 },
  name: { fontSize: 16, lineHeight: 20, fontWeight: '600' },
  description: { fontSize: 14, lineHeight: 18 },
  divider: { height: 1, marginHorizontal: -16 },
  warningBody: { gap: 24 },
  body: { gap: 16 },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '300' },
  disclaimer: { gap: 8 },
  preferences: { gap: 16 },
  checkboxRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  checkboxLabel: { flex: 1, fontSize: 14, lineHeight: 20 },
  acceptCheckbox: { borderRadius: 4.8, borderWidth: 2.4 },
  noticeLink: { fontWeight: '700' },
  confirmButton: { height: 48 },
  scrollContent: { paddingTop: 16, paddingBottom: 8 },
  noticeContent: { paddingTop: 16, paddingBottom: 8 },
  notice: { gap: 24 },
  noticeParagraph: { fontSize: 16, lineHeight: 20, fontWeight: '300' },
});
