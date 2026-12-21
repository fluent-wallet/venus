import ArrowLeft from '@assets/icons/arrow-left.svg';
import BrowserDisconnected from '@assets/icons/browser-disconnected.svg';
import Clear from '@assets/icons/clear.svg';
import Search from '@assets/icons/search.svg';
import BSIMCardWallet from '@assets/icons/wallet-bsim.webp';
import HDWallet from '@assets/icons/wallet-hd.webp';
import ImportedWallet from '@assets/icons/wallet-Imported.webp';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import { type IAccount, type IAddress, VaultType } from '@service/core';
import { toDataUrl } from '@utils/blockies';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

type Props = {
  tabCount: number;
  onShowTabs: () => void;
  url: string;
  addressInput: string;
  isEditingAddress: boolean;
  invalidAddress: boolean;
  onBack: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onChange: (value: string) => void;
  onSubmit: () => void;
  account?: IAccount | null;
  address?: IAddress | null;
  onShowConnection: () => void;
};

export function BrowserToolbar({
  tabCount,
  onShowTabs,
  url,
  addressInput,
  isEditingAddress,
  invalidAddress,
  onBack,
  onEdit,
  onCancel,
  onChange,
  onSubmit,
  account,
  address,
  onShowConnection,
}: Props) {
  const { colors, mode, palette } = useTheme();
  const { t } = useTranslation();
  const isConnected = !!account && !!address;
  const placeholderColor = mode === 'dark' ? palette.gray5 : palette.gray4;

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        {isEditingAddress ? (
          <>
            <View style={[styles.editField, { borderColor: invalidAddress ? palette.red : colors.borderPrimary }]}>
              <View style={styles.searchIcon}>
                <Search color={colors.iconThird} />
              </View>
              <TextInput
                accessibilityLabel={t('browser.addressPlaceholder')}
                autoFocus
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                returnKeyType="go"
                submitBehavior="submit"
                selectTextOnFocus
                spellCheck={false}
                value={addressInput}
                onChangeText={onChange}
                onSubmitEditing={onSubmit}
                placeholder={t('browser.addressPlaceholder')}
                placeholderTextColor={placeholderColor}
                selectionColor={colors.actionPrimary}
                style={[styles.input, { color: colors.textPrimary }]}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common.cancel')}
              onPress={onCancel}
              style={({ pressed }) => [styles.cancel, { borderColor: colors.borderThird, backgroundColor: pressed ? colors.underlay : 'transparent' }]}
            >
              <Clear color={colors.iconPrimary} />
            </Pressable>
          </>
        ) : (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common.return')}
              onPress={onBack}
              style={({ pressed }) => [styles.back, { borderColor: colors.borderThird, backgroundColor: pressed ? colors.underlay : 'transparent' }]}
            >
              <ArrowLeft color={colors.iconPrimary} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={url || t('browser.addressPlaceholder')}
              onPress={onEdit}
              style={({ pressed }) => [styles.address, { borderColor: colors.borderThird, backgroundColor: pressed ? colors.underlay : 'transparent' }]}
            >
              {!url && (
                <View style={styles.searchIcon}>
                  <Search color={colors.iconThird} />
                </View>
              )}
              <Text numberOfLines={1} style={[styles.addressText, { color: url ? colors.textPrimary : placeholderColor }]}>
                {url || t('browser.addressPlaceholder')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('browser.tabsCount', { count: tabCount })}
              onPress={onShowTabs}
              style={({ pressed }) => [styles.tabs, { borderColor: colors.borderThird, backgroundColor: pressed ? colors.underlay : 'transparent' }]}
            >
              <Text style={[styles.count, { color: colors.textPrimary }]}>{tabCount}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isConnected ? `${t('dappConnection.selectAccount')}, ${account.nickname}, ${address.address}` : t('browser.notConnected')}
              accessibilityState={{ disabled: !isConnected }}
              disabled={!isConnected}
              onPress={onShowConnection}
              testID="site-connection"
              style={({ pressed }) => [styles.connection, { borderColor: colors.borderThird, backgroundColor: pressed ? colors.underlay : 'transparent' }]}
            >
              {isConnected ? (
                <View style={styles.avatar}>
                  <Image source={{ uri: toDataUrl(address.address) }} style={styles.accountImage} />
                  <Image
                    source={
                      account.vaultType === VaultType.BSIM
                        ? BSIMCardWallet
                        : account.vaultType === VaultType.HierarchicalDeterministic
                          ? HDWallet
                          : ImportedWallet
                    }
                    style={styles.walletType}
                  />
                </View>
              ) : (
                <View style={styles.disconnectedIcon}>
                  <BrowserDisconnected />
                </View>
              )}
            </Pressable>
          </>
        )}
      </View>
      {invalidAddress && (
        <Text accessibilityRole="alert" style={[styles.validation, { color: palette.red }]}>
          {t('browser.invalidAddress')}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  back: {
    width: 40,
    minHeight: 40,
    borderWidth: 1,
    borderTopLeftRadius: 6,
    borderBottomLeftRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  address: {
    flex: 1,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderLeftWidth: 0,
    gap: 4,
  },
  addressText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 21,
    fontWeight: '300',
  },
  tabs: {
    width: 40,
    minHeight: 40,
    borderWidth: 1,
    borderLeftWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: {
    fontSize: 14,
    lineHeight: 21,
    fontWeight: '300',
  },
  connection: {
    width: 40,
    minHeight: 40,
    borderWidth: 1,
    borderLeftWidth: 0,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  disconnectedIcon: { width: 24, height: 24, paddingTop: 5 },
  accountImage: { width: 22, height: 22, borderRadius: 11 },
  walletType: { position: 'absolute', width: 20, height: 20, right: -4, bottom: -4 },
  editField: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 40,
    paddingHorizontal: 10,
    gap: 4,
    borderWidth: 1,
    borderRadius: 6,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    paddingVertical: 4,
    paddingHorizontal: 0,
    fontFamily: 'Sora',
    fontSize: 14,
    fontWeight: '300',
  },
  searchIcon: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancel: {
    width: 40,
    minHeight: 40,
    marginLeft: 2,
    borderWidth: 1,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  validation: {
    marginTop: 8,
    fontSize: 12,
    lineHeight: 18,
  },
});
