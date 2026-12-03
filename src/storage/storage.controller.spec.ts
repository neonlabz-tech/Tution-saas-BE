import { Role } from '../enums/role.enum.js';
import { StorageController } from './storage.controller.js';
import type { StorageService } from './storage.service.js';

describe('Storage object ownership', () => {
  it('lets a teacher delete their upload and rejects another account’s key', async () => {
    const storage = {
      getObjectKey: (key: string) => key,
      uploadFile: vi.fn().mockImplementation((_file, folder: string) => ({
        key: folder + '/file.pdf',
      })),
      deleteFile: vi.fn().mockResolvedValue(true),
    };
    const controller = new StorageController(storage as unknown as StorageService);
    const teacher = { sub: 'teacher-id', role: Role.TEACHER, email: '', fullName: '' };
    const file = { originalname: 'file.pdf', mimetype: 'application/pdf', size: 5, buffer: Buffer.from('%PDF-') };
    const ownUpload = await controller.uploadFile(teacher, file, 'materials');
    const otherUpload = await controller.uploadFile({ ...teacher, sub: 'other-id' }, file, 'materials');

    await expect(controller.deleteFile(teacher, otherUpload.key)).rejects.toMatchObject({ status: 403 });
    expect(storage.deleteFile).not.toHaveBeenCalled();
    await expect(controller.deleteFile(teacher, ownUpload.key)).resolves.toMatchObject({ success: true });
  });
});
