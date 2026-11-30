import ExternalWebsiteIllustration from '@assets/images/browser-external-website.svg';
import Button from '@components/Button';
import Checkbox from '@components/Checkbox';
import Sheet, { SheetBody, SheetFooter, SheetHandle, SheetScrollView } from '@components/Sheet';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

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
          showNotice={showNotice}
          onShowNotice={() => setShowNotice(true)}
          isConfirming={isConfirming}
          onConfirm={confirm}
          onCancel={cancel}
        />
      )}
    </Sheet>
  );
}

type WarningContentProps = {
  url: string;
  showNotice: boolean;
  onShowNotice: () => void;
  isConfirming: boolean;
  onConfirm: (dontRemind: boolean) => Promise<void>;
  onCancel: () => void;
};

function WarningContent({ url, showNotice, onShowNotice, isConfirming, onConfirm, onCancel }: WarningContentProps) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [dontRemind, setDontRemind] = useState(false);
  const hostname = new URL(url).hostname;

  return (
    <>
      <SheetHandle />
      <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>
        {t(showNotice ? 'browser.externalWebsite.riskNotice' : 'browser.externalWebsite.title')}
      </Text>
      <SheetScrollView key={showNotice ? 'notice' : 'warning'} contentContainerStyle={styles.scrollContent}>
        <SheetBody>
          {showNotice ? (
            <View style={styles.notice}>
              {(['terms', 'disclaimer', 'risks'] as const).map((paragraph) => (
                <Text key={paragraph} style={[styles.description, { color: colors.textPrimary }]}>
                  {t(`browser.externalWebsite.${paragraph}`)}
                </Text>
              ))}
            </View>
          ) : (
            <>
              <View style={styles.website}>
                <ExternalWebsiteIllustration />
                <Text selectable style={[styles.domain, { color: colors.textPrimary }]}>
                  {hostname}
                </Text>
              </View>
              <Text style={[styles.description, { color: colors.textPrimary }]}>
                <Trans
                  i18nKey="browser.externalWebsite.description"
                  components={{
                    notice: (
                      <Text
                        key="risk-notice"
                        accessibilityRole="link"
                        onPress={isConfirming ? undefined : onShowNotice}
                        style={[styles.noticeLink, { color: colors.textNotice }]}
                      />
                    ),
                  }}
                />
              </Text>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel={t('browser.externalWebsite.dontRemind')}
                accessibilityState={{ checked: dontRemind }}
                disabled={isConfirming}
                onPress={() => setDontRemind((checked) => !checked)}
                style={styles.checkboxRow}
              >
                <Checkbox
                  checked={dontRemind}
                  checkColor={colors.textThird}
                  style={[styles.checkbox, { backgroundColor: dontRemind ? colors.up : 'transparent' }]}
                  pointerEvents="none"
                />
                <Text style={[styles.checkboxLabel, { color: colors.textPrimary }]}>{t('browser.externalWebsite.dontRemind')}</Text>
              </Pressable>
            </>
          )}
        </SheetBody>
      </SheetScrollView>
      <SheetFooter>
        <Button loading={isConfirming} style={styles.confirmButton} onPress={() => onConfirm(dontRemind)}>
          {t(showNotice ? 'browser.externalWebsite.agree' : 'common.confirm')}
        </Button>
        {!showNotice && (
          <Pressable accessibilityRole="button" disabled={isConfirming} onPress={onCancel} style={styles.cancelButton}>
            <Text style={[styles.description, { color: colors.textPrimary }]}>{t('common.cancel')}</Text>
          </Pressable>
        )}
      </SheetFooter>
    </>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: 20,
    fontWeight: '600',
    lineHeight: 26,
    textAlign: 'center',
    paddingHorizontal: 16,
    marginBottom: 24,
  },
  scrollContent: {
    paddingBottom: 8,
  },
  website: {
    alignItems: 'center',
    gap: 16,
    marginBottom: 16,
  },
  domain: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    textAlign: 'center',
  },
  description: {
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '300',
  },
  noticeLink: {
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '600',
  },
  notice: {
    gap: 24,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginTop: 24,
    paddingVertical: 8,
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '300',
  },
  checkbox: {
    borderRadius: 4.8,
    borderWidth: 2.4,
  },
  confirmButton: {
    height: 48,
  },
  cancelButton: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
});
