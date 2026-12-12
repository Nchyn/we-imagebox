// 检查 URL 参数是否包含指定关键字
function checkUrlParam(keyword) {
    return (
        window.location.hash.includes(keyword) ||
        window.location.search.includes(keyword) ||
        window.parent.location.hash.includes(keyword) ||
        window.parent.parent.location.search.includes(keyword)
    );
}

// 获取按钮元素
function getBhoverButton(index) {
    return document.getElementsByClassName('bhover')[index];
}

// 切换确认框显示状态
function toggleConfirmDialog(visible) {
    const confirmDialog = document.getElementById('confirm');
    if (confirmDialog) {
        confirmDialog.style.display = visible ? 'block' : 'none';
    }
}

// 设置确认框的按钮事件
function setupConfirmDialog(onConfirm) {
    const cancelBtn = document.getElementById('btn-confirm-cancel');
    const confirmBtn = document.getElementById('btn-confirm-confirm');
    const closeIcon = document.querySelector('.icon-close');
    if (closeIcon) {
        closeIcon.addEventListener('click', () => {
            toggleConfirmDialog(false);
        });
    }

    if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
            toggleConfirmDialog(false);
        });
    }

    if (confirmBtn) {
        confirmBtn.addEventListener('click', () => {
            toggleConfirmDialog(false);
            if (onConfirm) {
                onConfirm();
            }
        });
    }
}

function handleNewProject() {
    if (checkUrlParam('new_project')) {
        const btn = getBhoverButton(0);
        if (btn) {
            btn.click();
        }
    }
}

function handleNewPicture() {
    if (checkUrlParam('new_picture')) {
        toggleConfirmDialog(true);
        setupConfirmDialog(() => {
            const btn = getBhoverButton(1);
            if (btn) {
                btn.click();
            }
        });
    }
}

function initLaunch() {
    document.addEventListener('DOMContentLoaded', () => {
        handleNewProject();
        handleNewPicture();
    });
}

initLaunch();
