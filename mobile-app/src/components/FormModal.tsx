import React from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableWithoutFeedback,
  useWindowDimensions,
  View,
} from 'react-native';
import { Focusable } from './Focusable';
import { colors } from './ui';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';

interface FormModalProps {
  visible: boolean;
  title: string;
  onCancel: () => void;
  onSubmit: () => void;
  submitLabel?: string;
  submitting?: boolean;
  submitDisabled?: boolean;
  children: React.ReactNode;
}

export function FormModal({
  visible,
  title,
  onCancel,
  onSubmit,
  submitLabel = 'Save',
  submitting = false,
  submitDisabled = false,
  children,
}: FormModalProps) {
  const keyboardHeight = useKeyboardHeight();
  const { height: winHeight } = useWindowDimensions();
  const maxSheetHeight = Math.max(240, (winHeight - keyboardHeight) * 0.92);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onCancel}
      statusBarTranslucent
    >
      <View style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
        {/* sibling (not ancestor) so child scrollables aren't fighting a parent Pressable */}
        {/* Not focusable: it comes first in the window, so a remote or keyboard
            would start on it and select would close the sheet. Back closes it.
            On Android "accessible" makes a view focusable too, so both go. */}
        <TouchableWithoutFeedback onPress={onCancel} focusable={false} accessible={false}>
          <View style={StyleSheet.absoluteFill} />
        </TouchableWithoutFeedback>
        <View style={[styles.sheet, { maxHeight: maxSheetHeight }]}>
          <View style={styles.header}>
            <Focusable onPress={onCancel} style={styles.headerBtn}>
              <Text style={styles.cancel}>Cancel</Text>
            </Focusable>
            <Text style={styles.title}>{title}</Text>
            <Focusable
              onPress={onSubmit}
              disabled={submitDisabled || submitting}
              style={styles.headerBtn}
            >
              {submitting ? (
                <ActivityIndicator color={colors.accent} />
              ) : (
                <Text style={[styles.submit, submitDisabled && styles.submitDisabled]}>
                  {submitLabel}
                </Text>
              )}
            </Focusable>
          </View>
          <ScrollView
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bg,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    minHeight: 240,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  // Room for the focus ring around the label; the margins give it back.
  headerBtn: { paddingHorizontal: 10, paddingVertical: 6, marginHorizontal: -10, marginVertical: -6 },
  title: { color: colors.text, fontSize: 16, fontWeight: '600' },
  cancel: { color: colors.textDim, fontSize: 15 },
  submit: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  submitDisabled: { color: colors.border },
  body: { padding: 20, paddingBottom: 40 },
});
