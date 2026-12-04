import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from 'prisma/prisma.service';
import { Resend } from 'resend';
import { generateBorrowEmailHtml } from '../template/email/generateMail';
import { mergeLabBookings } from '../common/libs/utils';

@Injectable()
export class MailService {
  private readonly resend: Resend;
  private readonly from: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {
    this.resend = new Resend(process.env.RESEND_API_KEY);
    this.from = process.env.RESEND_FROM ?? 'noreply@example.com';
  }
  async sendBorrowRequest(requestId: string) {
    const request = await this.prisma.borrowRequest.findUnique({
      where: {
        id: requestId,
      },
      include: {
        equipmentDetail: {
          include: {
            equipmentRequestItems: {
              include: {
                equipment: {
                  select: {
                    id: true,
                    title: true,
                    mainImage: true,
                    description: true,
                    status: true,
                    subCategoryId: true,
                  },
                },
              },
            },
            equipmentSetRequestItems: {
              include: {
                equipmentSet: {
                  select: {
                    id: true,
                    title: true,
                    mainImage: true,
                  },
                },
              },
            },
          },
        },
        labBookingDetails: {
          include: {
            labBookings: {
              include: {
                laboratory: true,
              },
            },
          },
        },
      },
    });

    if (!request) return;

    const { equipmentDetail, labBookingDetails } = request;
    const labCount = mergeLabBookings(
      labBookingDetails?.labBookings ?? [],
    ).length;

    const hasEquipment = Boolean(
      (equipmentDetail?.equipmentRequestItems?.length ?? 0) > 0 ||
      (equipmentDetail?.equipmentSetRequestItems?.length ?? 0) > 0,
    );

    const hasLab = labCount > 0;
    const hasBoth = hasEquipment && hasLab;

    const teacherEmails = new Map<
      string,
      { teacherId: string; hasEquipment: boolean; hasLab: boolean }
    >();

    if (hasBoth && equipmentDetail && labBookingDetails) {
      if (equipmentDetail.teacherId === labBookingDetails.teacherId) {
        const teacher = await this.prisma.user.findUnique({
          where: {
            id: equipmentDetail.teacherId,
          },
        });

        if (teacher?.email) {
          teacherEmails.set(teacher.email, {
            teacherId: teacher.id,
            hasEquipment: true,
            hasLab: true,
          });
        }
      } else {
        const [teacherEquipment, teacherLab] = await Promise.all([
          this.prisma.user.findUnique({
            where: {
              id: equipmentDetail.teacherId,
            },
          }),

          this.prisma.user.findUnique({
            where: {
              id: labBookingDetails.teacherId,
            },
          }),
        ]);

        if (teacherEquipment?.email) {
          teacherEmails.set(teacherEquipment.email, {
            teacherId: teacherEquipment.id,
            hasEquipment: true,
            hasLab: false,
          });
        }

        if (teacherLab?.email) {
          teacherEmails.set(teacherLab.email, {
            teacherId: teacherLab.id,
            hasEquipment: false,
            hasLab: true,
          });
        }
      }
    } else if (hasEquipment && equipmentDetail) {
      const teacher = await this.prisma.user.findUnique({
        where: {
          id: equipmentDetail.teacherId,
        },
      });

      if (teacher?.email) {
        teacherEmails.set(teacher.email, {
          teacherId: teacher.id,
          hasEquipment: true,
          hasLab: false,
        });
      }
    } else if (hasLab && labBookingDetails) {
      const teacher = await this.prisma.user.findUnique({
        where: {
          id: labBookingDetails.teacherId,
        },
      });

      if (teacher?.email) {
        teacherEmails.set(teacher.email, {
          teacherId: teacher.id,
          hasEquipment: false,
          hasLab: true,
        });
      }
    }

    const frontendUrl =
      process.env.FRONTEND_DEV_URL ||
      process.env.FRONTEND_URL ||
      'http://localhost:3000';

    for (const [email, data] of teacherEmails.entries()) {
      try {
        const token = await this.generateApprovalToken({
          requestId: request.id,
          equipmentDetailId:
            equipmentDetail?.teacherId === data.teacherId
              ? equipmentDetail.id
              : undefined,
          labDetailId:
            labBookingDetails?.teacherId === data.teacherId
              ? labBookingDetails.id
              : undefined,
        });

        const approvalLink = `${frontendUrl}/approve/${token}`;

        const equipmentCount =
          (equipmentDetail?.equipmentRequestItems.length ?? 0) +
          (equipmentDetail?.equipmentSetRequestItems.length ?? 0);

        const emailHtml = await generateBorrowEmailHtml({
          approvalLink,
          fullName: request.fullName,
          studentId: request.studentId,
          email: request.email,
          phone: request.phone,
          educationLevel: request.educationLevel,
          equipmentCount: data.hasEquipment ? equipmentCount : 0,
          labCount: data.hasLab ? labCount : 0,
        });

        console.log(`Approval link for ${email}:`, approvalLink);
        console.log(token);

        const response = await this.resend.emails.send({
          from: this.from,
          to: email,
          subject: 'มีคำขอใหม่รอการอนุมัติ - Review Required',
          html: emailHtml,
        });

        console.log(`Resend response for ${email}:`, response);
      } catch (error) {
        console.error(`Failed to send email to ${email}:`, error);
      }
    }

    return { success: true };
  }

  async generateApprovalToken(data: {
    requestId: string;
    equipmentDetailId?: string;
    labDetailId?: string;
  }) {
    return this.jwt.signAsync(data, {
      secret: process.env.JWT_APPROVAL_SECRET,
      expiresIn: '1d',
    });
  }
}
