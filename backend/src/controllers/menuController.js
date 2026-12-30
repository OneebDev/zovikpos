const { prisma } = require('../config/db');
const { generateQR } = require('../utils/generateQRCode');
const { broadcastEvent } = require('../sockets/socket');
const crypto = require('crypto');
const { convertUnit } = require('../utils/unitConverter');

const menuCache = new Map();
const MENU_CACHE_TTL_MS = 0; // Always serve live stock availability

const clearMenuCache = () => menuCache.clear();

const getAllItems = async (req, res) => {
  const { all, refresh } = req.query;
  const cacheKey = `menu_${all === 'true' ? 'all' : 'active'}`;

  if (refresh !== 'true' && menuCache.has(cacheKey)) {
    const cached = menuCache.get(cacheKey);
    if (Date.now() - cached.timestamp < MENU_CACHE_TTL_MS) {
      return res.json(cached.payload);
    }
  }

  try {
    const whereClause = {};
    if (all !== 'true') {
      whereClause.isActive = true;
    }
    const items = await prisma.menuItem.findMany({
      where: whereClause,
      include: {
        recipeItems: {
          include: { inventoryItem: true }
        }
      },
      orderBy: { name: 'asc' }
    });

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todaySoldRows = await prisma.orderItem.groupBy({
      by: ['menuItemId'],
      where: {
        prepStatus: { not: 'CANCELLED' },
        order: {
          createdAt: { gte: startOfToday },
          status: { notIn: ['CANCELLED', 'REJECTED', 'PAYMENT_FAILED'] },
        },
      },
      _sum: { quantity: true },
    });
    const soldTodayMap = new Map(todaySoldRows.map((r) => [r.menuItemId, r._sum.quantity || 0]));

    const enrichedItems = items.map(item => {
      let rawIngredientsAvailable = true;
      const outOfStockIngredients = [];
      let maxCookable = Infinity;

      if (item.recipeItems && item.recipeItems.length > 0) {
        for (const r of item.recipeItems) {
          const inv = r.inventoryItem;
          if (!inv || (inv.stockLevel ?? 0) <= 0) {
            rawIngredientsAvailable = false;
            if (inv?.name) outOfStockIngredients.push(inv.name);
            maxCookable = 0;
            continue;
          }
          let neededInInvUnit = r.quantity;
          try {
            neededInInvUnit = convertUnit(r.quantity, r.unit, inv.unit, inv.packageConversions, inv.name);
          } catch {
            neededInInvUnit = r.quantity;
          }
          if (neededInInvUnit > 0) {
            const possible = Math.floor(inv.stockLevel / neededInInvUnit);
            if (possible < maxCookable) maxCookable = possible;
          }
        }
      }

      const preparedStock = Math.max(0, item.stock ?? 0);
      const cookableStock = (item.recipeItems && item.recipeItems.length > 0)
        ? (maxCookable === Infinity ? 0 : Math.max(0, maxCookable))
        : 0;

      const hasRecipes = item.recipeItems && item.recipeItems.length > 0;
      const baseSellableStock = hasRecipes ? cookableStock : preparedStock;
      const soldToday = soldTodayMap.get(item.id) || 0;
      const hasDailyLimit = item.dailyLimit !== null && item.dailyLimit !== undefined && item.dailyLimit >= 0;
      const remainingDailyLimit = hasDailyLimit ? Math.max(0, item.dailyLimit - soldToday) : null;
      const sellableStock = item.isSoldOut ? 0 : (hasDailyLimit ? Math.min(baseSellableStock, remainingDailyLimit) : baseSellableStock);

      const isAvailable = Boolean(item.isActive && !item.isSoldOut && sellableStock > 0);

      const result = {
        ...item,
        stock: sellableStock,
        sellableStock,
        soldToday,
        remainingDailyLimit,
        isAvailable,
        rawIngredientsAvailable,
      };

      // Only expose technical ingredient names to admin / vendor view, never to customer menu (Problem 1)
      if (all === 'true') {
        result.outOfStockIngredients = outOfStockIngredients;
      }

      return result;
    });

    const payload = { items: enrichedItems };
    menuCache.set(cacheKey, { timestamp: Date.now(), payload });
    return res.json(payload);
  } catch (error) {
    console.error('Fetch menu items error:', error);
    return res.status(500).json({ error: 'Failed to retrieve menu items.' });
  }
};

const getItemById = async (req, res) => {
  const { id } = req.params;
  try {
    const item = await prisma.menuItem.findUnique({
      where: { id: parseInt(id) }
    });
    if (!item) {
      return res.status(404).json({ error: 'Menu item not found.' });
    }
    return res.json({ item });
  } catch (error) {
    console.error('Fetch menu item error:', error);
    return res.status(500).json({ error: 'Failed to retrieve menu item.' });
  }
};
const createItem = async (req, res) => {
  const { name, description, price, type, category, unit, groupName, stock, dailyLimit, prepTime, imageUrl, isActive } = req.body;
  if (!name || price === undefined || !category) {
    return res.status(400).json({ error: 'Name, price, and category are required.' });
  }

  try {
    const item = await prisma.menuItem.create({
      data: {
        name,
        description: description || null,
        price: parseFloat(price),
        type: type || 'food',
        category,
        unit: unit || '1 No.',
        groupName: groupName || null,
        stock: stock !== undefined ? parseInt(stock, 10) : 0,
        dailyLimit: dailyLimit !== undefined && dailyLimit !== '' && dailyLimit !== null && parseInt(dailyLimit, 10) > 0 ? parseInt(dailyLimit, 10) : null,
        prepTime: prepTime !== undefined ? parseInt(prepTime, 10) : 5,
        imageUrl: imageUrl || null,
        isActive: isActive !== undefined ? Boolean(isActive) : true
      }
    });
    clearMenuCache();
    broadcastEvent('menu:update', item);
    return res.status(201).json({ message: 'Menu item created successfully.', item });
  } catch (error) {
    console.error('Create menu item error:', error);
    return res.status(500).json({ error: 'Failed to create menu item.' });
  }
};

const updateItem = async (req, res) => {
  const { id } = req.params;
  const { name, description, price, type, category, unit, groupName, stock, dailyLimit, prepTime, imageUrl, isActive, isSoldOut } = req.body;
  try {
    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (description !== undefined) updateData.description = description;
    if (price !== undefined) updateData.price = parseFloat(price);
    if (type !== undefined) updateData.type = type;
    if (category !== undefined) updateData.category = category;
    if (unit !== undefined) updateData.unit = unit;
    if (groupName !== undefined) updateData.groupName = groupName;
    if (stock !== undefined) updateData.stock = parseInt(stock, 10);
    if (dailyLimit !== undefined) {
      const parsedLimit = dailyLimit === '' || dailyLimit === null ? null : parseInt(dailyLimit, 10);
      updateData.dailyLimit = parsedLimit !== null && !isNaN(parsedLimit) && parsedLimit >= 0 ? parsedLimit : null;
    }
    if (req.body.addStock !== undefined) {
      const addVal = parseInt(req.body.addStock, 10);
      if (!isNaN(addVal) && addVal > 0) updateData.stock = { increment: addVal };
    }
    if (prepTime !== undefined) updateData.prepTime = parseInt(prepTime, 10);
    if (imageUrl !== undefined) updateData.imageUrl = imageUrl || null;
    if (isActive !== undefined) updateData.isActive = isActive;
    if (isSoldOut !== undefined) updateData.isSoldOut = Boolean(isSoldOut);

    // If image is being replaced, delete the old one from storage
    if (imageUrl !== undefined) {
      const existing = await prisma.menuItem.findUnique({ where: { id: parseInt(id) } });
      if (existing && existing.imageUrl && existing.imageUrl !== imageUrl) {
        await deleteImageByUrl(existing.imageUrl);
      }
    }

    const item = await prisma.menuItem.update({
      where: { id: parseInt(id) },
      data: updateData
    });
    clearMenuCache();
    broadcastEvent('menu:update', item);
    return res.json({ message: 'Menu item updated successfully.', item });
  } catch (error) {
    console.error('Update menu item error:', error);
    return res.status(500).json({ error: 'Failed to update menu item.' });
  }
};

const deleteItem = async (req, res) => {
  const { id } = req.params;
  try {
    // Fetch item first so we can clean up its image
    const existing = await prisma.menuItem.findUnique({ where: { id: parseInt(id) } });

    // Attempt hard delete first
    const item = await prisma.menuItem.delete({
      where: { id: parseInt(id) }
    });

    // Delete image from storage after successful DB removal
    if (existing) await deleteImageByUrl(existing.imageUrl);

    clearMenuCache();
    broadcastEvent('menu:update', { ...item, deleted: true });
    return res.json({ message: 'Menu item deleted successfully from database.', item });
  } catch (error) {
    console.warn(`Constraint failure on hard delete: ${error.message}. Performing soft delete.`);
    try {
      const item = await prisma.menuItem.update({
        where: { id: parseInt(id) },
        data: { isActive: false }
      });
      // For soft delete, image stays since the record still exists (deactivated)
      clearMenuCache();
      broadcastEvent('menu:update', item);
      return res.json({ message: 'Menu item deactivated (soft deleted) successfully due to order history references.', item });
    } catch (softError) {
      console.error('Delete menu item error:', softError);
      return res.status(500).json({ error: 'Failed to delete menu item.' });
    }
  }
};

const bulkDeleteItems = async (req, res) => {
  const { ids, category } = req.body;
  try {
    let itemIds = [];
    if (category && category !== 'ALL') {
      const itemsInCat = await prisma.menuItem.findMany({
        where: { category },
        select: { id: true, imageUrl: true },
      });
      itemIds = itemsInCat.map((i) => i.id);
    } else if (Array.isArray(ids) && ids.length > 0) {
      itemIds = ids.map((id) => parseInt(id, 10)).filter(Boolean);
    } else {
      return res.status(400).json({ error: 'Please select items or specify a category to delete.' });
    }

    if (itemIds.length === 0) {
      return res.json({ message: 'No items found matching deletion criteria.', count: 0 });
    }

    let deletedCount = 0;
    let deactivatedCount = 0;

    for (const targetId of itemIds) {
      const existing = await prisma.menuItem.findUnique({ where: { id: targetId } });
      if (!existing) continue;

      try {
        await prisma.menuItem.delete({ where: { id: targetId } });
        if (existing.imageUrl) await deleteImageByUrl(existing.imageUrl);
        deletedCount++;
      } catch {
        // Soft delete / deactivate if referenced in order history
        await prisma.menuItem.update({
          where: { id: targetId },
          data: { isActive: false },
        });
        deactivatedCount++;
      }
    }

    clearMenuCache();
    broadcastEvent('menu:bulk-update', { action: 'BULK_DELETE', count: deletedCount + deactivatedCount });

    return res.json({
      message: `Processed ${itemIds.length} menu items: ${deletedCount} permanently deleted, ${deactivatedCount} deactivated due to order history.`,
      count: deletedCount + deactivatedCount,
      deletedCount,
      deactivatedCount,
    });
  } catch (error) {
    console.error('Bulk delete menu items error:', error);
    return res.status(500).json({ error: 'Failed to process bulk menu item deletion.' });
  }
};

const generateMenuQR = async (req, res) => {
  const { id } = req.params;
  const { tableId } = req.query; // optional table ID parameter
  try {
    const item = await prisma.menuItem.findUnique({
      where: { id: parseInt(id) }
    });
    if (!item) {
      return res.status(404).json({ error: 'Menu item not found.' });
    }

    const payload = JSON.stringify({
      menuItemId: item.id,
      name: item.name,
      price: item.price,
      tableId: tableId || 'table_1'
    });

    const qrDataUrl = await generateQR(payload);
    return res.json({ qrCode: qrDataUrl });
  } catch (error) {
    console.error('QR code generation error:', error);
    return res.status(500).json({ error: 'Failed to generate QR code.' });
  }
};

const fs = require('fs');
const path = require('path');

/**
 * Delete an image from Supabase Storage or local /uploads.
 * @param {string|null} imageUrl  - The stored imageUrl of the menu item.
 */
async function deleteImageByUrl(imageUrl) {
  if (!imageUrl) return;

  // ── Supabase bucket ──────────────────────────────────────────────
  if (imageUrl.includes('supabase') || imageUrl.startsWith('https://')) {
    try {
      const supabase = require('../config/supabaseClient');
      // Extract just the filename from the full public URL
      const fileName = imageUrl.split('/').pop().split('?')[0];
      const { error } = await supabase.storage
        .from('Menu Images')
        .remove([fileName]);
      if (error) {
        console.warn('⚠️  Supabase delete notice:', error.message);
      } else {
        console.log('🗑️  Deleted from Supabase bucket:', fileName);
      }
    } catch (err) {
      console.warn('⚠️  Supabase delete error:', err.message);
    }
    return;
  }

  // ── Local /uploads fallback ───────────────────────────────────────
  if (imageUrl.startsWith('/uploads/')) {
    try {
      const filePath = path.join(__dirname, '../../uploads', path.basename(imageUrl));
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        console.log('🗑️  Deleted local upload:', filePath);
      }
    } catch (err) {
      console.warn('⚠️  Local file delete error:', err.message);
    }
  }
}

/**
 * Upload Menu Item Image (Saves file to /uploads and returns web URL)
 */
const uploadImage = async (req, res) => {
  const { imageBase64 } = req.body;

  if (typeof imageBase64 !== 'string' || !imageBase64) {
    return res.status(400).json({ error: 'No image data provided for upload.' });
  }

  try {
    const matches = imageBase64.match(/^data:(image\/(?:jpeg|png|webp|jpg));base64,([A-Za-z0-9+/]+={0,2})$/i);
    if (!matches) {
      return res.status(400).json({
        error: 'Invalid image format. Only JPG, JPEG, PNG, and WEBP formats are supported.',
      });
    }

    const declaredMimeType = matches[1].toLowerCase();
    const base64Data = matches[2];
    const maxUploadBytes = Number(process.env.MAX_IMAGE_UPLOAD_BYTES) || 5 * 1024 * 1024;
    const maxBase64Chars = Math.ceil(maxUploadBytes / 3) * 4;
    if (base64Data.length > maxBase64Chars || base64Data.length % 4 !== 0) {
      return res.status(400).json({ error: `Image data is invalid or exceeds the ${Math.round(maxUploadBytes / (1024 * 1024))}MB size limit.` });
    }

    const buffer = Buffer.from(base64Data, 'base64');

    if (buffer.length > maxUploadBytes) {
      return res.status(400).json({
        error: `File size exceeds maximum allowed limit of ${Math.round(maxUploadBytes / (1024 * 1024))}MB.`,
      });
    }

    let actualMimeType = null;
    if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      actualMimeType = 'image/png';
    } else if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      actualMimeType = 'image/jpeg';
    } else if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
      actualMimeType = 'image/webp';
    }

    const normalizedDeclaredMimeType = declaredMimeType === 'image/jpg' ? 'image/jpeg' : declaredMimeType;
    if (!actualMimeType || actualMimeType !== normalizedDeclaredMimeType) {
      return res.status(400).json({ error: 'Image content does not match its declared file type.' });
    }

    const ext = actualMimeType === 'image/png' ? 'png' : actualMimeType === 'image/webp' ? 'webp' : 'jpg';
    const mimeType = actualMimeType;
    const uniqueName = `menu_${crypto.randomBytes(16).toString('hex')}.${ext}`;

    // Attempt Supabase Storage Upload first
    try {
      const supabase = require('../config/supabaseClient');
      const { error } = await supabase.storage
        .from('Menu Images')
        .upload(uniqueName, buffer, {
          contentType: mimeType,
          upsert: true,
        });

      if (!error) {
        const { data: publicUrlData } = supabase.storage
          .from('Menu Images')
          .getPublicUrl(uniqueName);

        if (publicUrlData && publicUrlData.publicUrl) {
          console.log('✅ Image uploaded successfully to Supabase Storage bucket:', publicUrlData.publicUrl);
          return res.json({
            message: 'Image uploaded successfully to Supabase Storage.',
            imageUrl: publicUrlData.publicUrl,
          });
        }
      } else {
        console.warn('Supabase storage upload notice:', error.message);
      }
    } catch (supaErr) {
      console.warn('Supabase storage upload exception:', supaErr.message);
    }

    // Local fallback storage
    const uploadsDir = path.join(__dirname, '../../uploads');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const filePath = path.join(uploadsDir, uniqueName);
    fs.writeFileSync(filePath, buffer);

    const imageUrl = `/uploads/${uniqueName}`;
    return res.json({
      message: 'Image uploaded successfully.',
      imageUrl,
    });
  } catch (error) {
    console.error('Image upload error:', error);
    return res.status(500).json({ error: 'Failed to process and store image.' });
  }
};

module.exports = {
  getAllItems,
  getItemById,
  createItem,
  updateItem,
  deleteItem,
  bulkDeleteItems,
  generateMenuQR,
  uploadImage,
};
