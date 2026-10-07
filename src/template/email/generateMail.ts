import { render } from '@react-email/render';
import React from 'react';
import { BorrowRequestEmail } from './BorrowRequest';

type generateBorrowEmailHtmlProps = {
  fullName: string;
  studentId: string;
  email: string;
  phone: string;
  educationLevel: string;
  equipmentCount: number;
  labCount: number;
  approvalLink: string;
};

export const generateBorrowEmailHtml = async (
  props: generateBorrowEmailHtmlProps,
): Promise<string> => {
  return await render(React.createElement(BorrowRequestEmail, props));
};
